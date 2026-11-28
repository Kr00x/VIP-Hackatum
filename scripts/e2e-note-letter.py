# End-to-end browser check for the clinical note panel, the report comparison and the letter tool.
# Run from the repo root: python3 scripts/e2e-note-letter.py   (needs Playwright + Chrome; starts its own servers)
import asyncio, json, os, re, signal, subprocess, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
        # Round 5: the camera is always on (no "No camera" choice), so give headless Chrome a fake webcam.
        '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']

def wait_http(url, timeout=40):
    end = time.time() + timeout
    while time.time() < end:
        try:
            urllib.request.urlopen(url, timeout=2)
            return
        except Exception:
            time.sleep(0.5)
    raise RuntimeError(f'{url} did not come up')

def start(cmd, env=None):
    return subprocess.Popen(cmd, cwd=ROOT, env={**os.environ, **(env or {})}, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, start_new_session=True)

def stop(proc):
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass

# A fake OpenAI-compatible text model that answers every request with a valid case for a new patient.
answer = json.loads((ROOT / 'cases/tia-teacher-anxious.json').read_text())
answer['patient']['name'] = 'Erika Vogel'
form_answer = json.loads(json.dumps(answer))
form_answer['patient'].update(name='Jonas Keller', sex='M')
class FakeModel(BaseHTTPRequestHandler):
    fail = 0  # number of upcoming requests answered with garbage (generation then fails validation)
    def do_POST(self):
        request = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        reply = form_answer if b'Case form from the examiner' in request else answer
        content = 'not a case' if FakeModel.fail > 0 else json.dumps(reply)
        FakeModel.fail = max(0, FakeModel.fail - 1)
        body = json.dumps({'choices': [{'message': {'content': content}}]}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass

async def note_flow(page):
    await page.goto('http://localhost:5173/')
    await page.get_by_text('Day One on the Stroke Unit').click()
    await page.get_by_text('Review scenario').click()
    await page.get_by_role('button', name='Begin encounter').click()
    await page.wait_for_timeout(15000)  # Round 5: the encounter starts in the room, already in conversation
    todo = page.locator('details.vip-todo')
    assert await todo.count() == 1, 'training mode shows the to-do list'
    assert re.search(r'To do\s*\d+%', await todo.locator('summary').inner_text()), await todo.locator('summary').inner_text()
    panel = page.locator('details.vip-note')
    assert await panel.count() == 1, 'training mode shows the clinical note panel'
    assert not await panel.evaluate('d => d.open'), 'panel starts collapsed'
    box = page.get_by_placeholder('Type a message')
    # A closed first question misses "open question": red box with the mistake and a tip.
    # (Body-language mistakes need the webcam loop, which cannot run at this headless frame rate; test-game covers them.)
    await box.fill('Is your arm weak?'); await page.get_by_role('button', name='Send').click()
    mistake = page.locator('.vip-mistake')
    await mistake.wait_for(state='visible', timeout=8000)
    text = await mistake.inner_text()
    assert 'Missed: Starts with an open clinical question' in text and 'tell their story' in text, text
    await page.screenshot(path='/tmp/e2e-mistake.png')
    await page.wait_for_timeout(5000)
    for q in ['When did this start?', 'What brought you in today?', 'Which arm was weak?', 'Do you take any medicines for your heart?']:
        await box.fill(q); await page.get_by_role('button', name='Send').click(); await page.wait_for_timeout(5000)
    await page.wait_for_timeout(3000)
    await todo.locator('summary').click()
    assert await todo.locator('li[data-status="done"]').count() >= 1, 'something on the list turned green'
    assert await todo.locator('li[data-status="open"]').count() >= 1, 'open items are listed'
    await page.screenshot(path='/tmp/e2e-todo.png')
    assert await todo.locator('li[data-status="missed"]').count() >= 1, 'the missed open question is red on the list'
    await todo.locator('summary').click()
    count = await page.locator('details.vip-note .vip-note-count').inner_text()  # e.g. "3/7 covered"
    assert int(count.split('/')[0]) > 0, f'note should cover some sections, got {count!r}'
    await page.locator('details.vip-note summary').click()
    items = await page.locator('details.vip-note li').all_inner_texts()
    assert items, 'open panel lists note lines'
    await page.screenshot(path='/tmp/e2e-note-panel.png')
    # 100%: the mock patient cannot get there, so send a complete list through the app's own event bus (dev server).
    banner = page.locator('.vip-complete')
    assert not await banner.is_visible(), 'no banner before 100%'
    await page.evaluate("""async () => { const { bus } = await import('/src/bus.ts');
      bus.emit('checklist:update', { percent: 100, complete: true, items: [] }); }""")
    await banner.wait_for(state='visible', timeout=5000)
    assert '100%' in await banner.inner_text()
    await banner.get_by_role('button', name='Finish interview').click()  # ends the encounter like End encounter
    section = page.locator('summary', has_text='Clinical note vs case file')
    await section.wait_for(timeout=30000)
    await section.click(); await section.scroll_into_view_if_needed()
    await page.screenshot(path='/tmp/e2e-note-section.png')
    await page.screenshot(path='/tmp/e2e-note-report.png', full_page=True)
    print('note flow ok:', count, 'items;', items[:3])

async def provenance_of(page, case_text):
    await page.locator('label.vip-case-card', has_text=case_text).click()
    await page.get_by_text('Review scenario').click()
    await page.locator('section.vip-scenario > h2').wait_for()
    provenance = page.locator('.vip-provenance')
    text = await provenance.inner_text() if await provenance.count() else ''
    await page.goto('http://localhost:5173/')
    return text

async def intro_flow(page):
    """Scenario intro: no authored-case statements, objectives only in Training, letter tool only on setup."""
    await page.goto('http://localhost:5173/')
    frank = page.locator('label.vip-case-card', has_text='Day One on the Stroke Unit')
    await frank.click(); await page.wait_for_timeout(1500)  # the selected card loads its source badge
    assert await page.get_by_text('Team-authored case').count() == 0, 'no team-authored badge on the start screen'
    letter_tool = page.locator('details.vip-letter')
    assert await letter_tool.is_visible(), 'letter tool is on the setup screen'
    assert await letter_tool.locator('button', has_text='Use template').is_disabled(), 'no text model: no template'
    await page.get_by_text('Review scenario').click()
    await page.locator('section.vip-scenario > h2').wait_for()
    body = await page.locator('body').inner_text()
    assert 'Fictional case written by the team' not in body, 'no fictional-case statement on the scenario screen'
    assert await page.locator('.vip-provenance').count() == 0, 'authored cases show no provenance line'
    assert await page.locator('section.vip-scenario > h3', has_text='Objectives').count() == 1, 'Training shows objectives'
    assert not await letter_tool.is_visible(), 'letter tool hidden on the scenario screen'
    await page.get_by_role('button', name='Back to setup').click()
    assert await letter_tool.is_visible(), 'letter tool back on setup'
    await page.locator('input[name=vip-mode][value=test]').check()
    await page.get_by_text('Review scenario').click()
    await page.locator('section.vip-scenario > h2').wait_for()
    assert await page.locator('section.vip-scenario > h3', has_text='Objectives').count() == 0, 'Test mode hides objectives'
    assert await page.locator('section.vip-scenario > h3', has_text='Your task').count() == 1, 'Test mode still shows the task'
    await page.screenshot(path='/tmp/e2e-intro-test-mode.png')
    await page.get_by_role('button', name='Begin encounter').click()
    await page.wait_for_timeout(12000)
    await page.get_by_placeholder('Type a message').fill('Is your arm weak?')
    await page.get_by_role('button', name='Send').click()
    await page.wait_for_timeout(3000)
    assert await page.locator('details.vip-todo').count() == 0, 'Test mode shows no to-do list'
    assert await page.locator('.vip-mistake').count() == 0, 'Test mode shows no red box'
    await page.goto('http://localhost:5173/')
    await page.locator('label.vip-case-card', has_text='Day One on the Stroke Unit').click()
    await page.locator('input[name=vip-mode][value=test]').check()
    await page.get_by_text('Review scenario').click()
    await page.locator('section.vip-scenario > h2').wait_for()
    await page.get_by_role('button', name='Back to setup').click()
    await page.locator('input[name=vip-mode][value=training]').check()
    print('intro flow ok')

async def letter_flow(page):
    await page.goto('http://localhost:5173/')
    assert await provenance_of(page, 'Day One on the Stroke Unit') == '', 'authored cases carry no statement'
    tool = page.locator('details.vip-letter')
    await tool.locator('summary').click()
    generate = tool.locator('button.vip-primary')
    assert await generate.is_disabled(), 'empty letter cannot be sent'
    letter = 'Dear colleague, I am referring Mrs Erika Vogel, 61, with transient right hand weakness.'
    await tool.locator('textarea').fill(letter)
    FakeModel.fail = 2  # first answer and the repair both fail -> 422
    await generate.click()
    status = tool.locator('[role=status]')
    assert 'up to a minute' in await status.inner_text(), 'honest wait message while generating'
    await page.wait_for_function("() => document.querySelector('details.vip-letter [role=status]').textContent.includes('Try again')", timeout=30000)
    assert await tool.locator('textarea').input_value() == letter, 'the letter is kept after a failure'
    assert (await generate.inner_text()).strip() == 'Try again'
    await page.screenshot(path='/tmp/e2e-letter-failed.png')
    await generate.click()
    card = page.locator('label.vip-case-card', has_text='Erika Vogel')
    await card.wait_for(timeout=20000)
    assert await card.locator('input').is_checked(), 'the new case is selected'
    await page.screenshot(path='/tmp/e2e-letter.png')
    assert "Generated from a doctor's letter provided by the examiner" in await provenance_of(page, 'Erika Vogel')
    print('letter flow ok')

async def template_flow(page):
    await page.goto('http://localhost:5173/')
    tool = page.locator('details.vip-letter')
    await tool.locator('summary').click()
    box = tool.locator('textarea')
    generate = tool.locator('button.vip-primary')
    template = tool.get_by_role('button', name='Use template')
    assert await template.is_enabled(), 'template available with a text model'
    await template.click()
    value = await box.input_value()
    assert value.startswith('Patient: [name, age, sex]') and '\nYour task:' in value and '\nObjectives:' in value, value[:80]
    assert await box.evaluate('t => t.value.slice(t.selectionStart, t.selectionEnd)') == '[name, age, sex]', 'first hint selected'
    assert await box.evaluate('t => t.scrollTop === 0 && t.scrollHeight <= t.clientHeight + 2'), 'the whole form is in view'
    assert await generate.is_enabled(), 'a form can be generated'
    await page.screenshot(path='/tmp/e2e-template.png')
    await box.fill('Notes from the ward round')
    await template.click()
    value = await box.input_value()
    assert value.startswith('Notes from the ward round\n\nPatient: [name, age, sex]'), 'existing text is kept above the form'
    filled = value.replace('Notes from the ward round\n\n', '').replace('Patient: [name, age, sex]', 'Patient: Jonas Keller, 54, M') \
        .replace('Your task:', 'Your task: Take a focused history.')
    await box.fill(filled)
    await generate.click()
    card = page.locator('label.vip-case-card', has_text='Jonas Keller')
    await card.wait_for(timeout=20000)
    assert await card.locator('input').is_checked(), 'the form case is selected'
    assert 'Generated from a case form filled in by the examiner' in await provenance_of(page, 'Jonas Keller')
    print('template flow ok')

async def main():
    before = {p.name for p in (ROOT / 'cases').glob('*.json')}
    vite = start(['npx', 'vite', '--port', '5173', '--strictPort'])
    server = start(['npx', 'tsx', 'server/index.ts'], {'PORT': '8787', 'OPENAI_API_KEY': '', 'TEXT_BASE_URL': ''})
    fake = HTTPServer(('127.0.0.1', 0), FakeModel)
    threading.Thread(target=fake.serve_forever, daemon=True).start()
    try:
        wait_http('http://localhost:5173/'); wait_http('http://127.0.0.1:8787/api/health')
        async with async_playwright() as p:
            browser = await p.chromium.launch(executable_path=CHROME, args=ARGS)
            page = await browser.new_page(viewport={'width': 1200, 'height': 760})
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            await intro_flow(page)
            await note_flow(page)
            stop(server); time.sleep(1)
            server = start(['npx', 'tsx', 'server/index.ts'], {'PORT': '8787', 'OPENAI_API_KEY': '',
                           'TEXT_BASE_URL': f'http://127.0.0.1:{fake.server_port}/v1', 'TEXT_API_KEY': 'test', 'TEXT_MODEL': 'fake'})
            wait_http('http://127.0.0.1:8787/api/health')
            await letter_flow(page)
            await template_flow(page)
            assert not errors, f'page errors: {errors}'
            await browser.close()
    finally:
        stop(server); stop(vite); fake.shutdown()
        for p in (ROOT / 'cases').glob('*.json'):
            if p.name not in before: p.unlink()
    print('e2e passed')

asyncio.run(main())
