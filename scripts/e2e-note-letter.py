# End-to-end browser check for the clinical note panel, the report comparison and the letter tool.
# Run from the repo root: python3 scripts/e2e-note-letter.py   (needs Playwright + Chrome; starts its own servers)
import asyncio, json, os, signal, subprocess, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']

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
class FakeModel(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers.get('Content-Length', 0)))
        body = json.dumps({'choices': [{'message': {'content': json.dumps(answer)}}]}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(body)
    def log_message(self, *a): pass

async def note_flow(page):
    await page.goto('http://localhost:5173/')
    await page.get_by_text('Day One on the Stroke Unit').click()
    await page.get_by_text('No camera (keys)').click()
    await page.get_by_text('Review scenario').click()
    await page.get_by_role('button', name='Begin encounter').click()
    await page.wait_for_timeout(15000)
    await page.keyboard.press('K'); await page.wait_for_timeout(3000)
    await page.keyboard.press('E'); await page.wait_for_timeout(4000)
    panel = page.locator('details.vip-note')
    assert await panel.count() == 1, 'training mode shows the clinical note panel'
    assert not await panel.evaluate('d => d.open'), 'panel starts collapsed'
    box = page.get_by_placeholder('Type a message')
    for q in ['What brought you in today?', 'Which arm was weak?', 'Do you take any medicines for your heart?']:
        await box.fill(q); await page.get_by_role('button', name='Send').click(); await page.wait_for_timeout(5000)
    await page.wait_for_timeout(3000)
    count = await page.locator('details.vip-note .vip-note-count').inner_text()
    assert int(count) > 0, f'note should have items, got {count!r}'
    await page.locator('details.vip-note summary').click()
    items = await page.locator('details.vip-note li').all_inner_texts()
    assert items, 'open panel lists note lines'
    await page.screenshot(path='/tmp/e2e-note-panel.png')
    await page.get_by_role('button', name='End encounter').click()
    section = page.locator('summary', has_text='Clinical note vs case file')
    await section.wait_for(timeout=30000)
    await section.click(); await section.scroll_into_view_if_needed()
    await page.screenshot(path='/tmp/e2e-note-section.png')
    await page.screenshot(path='/tmp/e2e-note-report.png', full_page=True)
    print('note flow ok:', count, 'items;', items[:3])

async def letter_flow(page):
    await page.goto('http://localhost:5173/')
    tool = page.locator('details.vip-letter')
    await tool.locator('summary').click()
    generate = tool.get_by_role('button', name='Generate patient')
    assert await generate.is_disabled(), 'empty letter cannot be sent'
    await tool.locator('textarea').fill('Dear colleague, I am referring Mrs Erika Vogel, 61, with transient right hand weakness.')
    await generate.click()
    card = page.locator('label.vip-case-card', has_text='Erika Vogel')
    await card.wait_for(timeout=20000)
    assert await card.locator('input').is_checked(), 'the new case is selected'
    await page.screenshot(path='/tmp/e2e-letter.png')
    print('letter flow ok')

async def main():
    created = ROOT / 'cases/erika-vogel.json'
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
            await note_flow(page)
            stop(server); time.sleep(1)
            server = start(['npx', 'tsx', 'server/index.ts'], {'PORT': '8787', 'OPENAI_API_KEY': '',
                           'TEXT_BASE_URL': f'http://127.0.0.1:{fake.server_port}/v1', 'TEXT_API_KEY': 'test', 'TEXT_MODEL': 'fake'})
            wait_http('http://127.0.0.1:8787/api/health')
            await letter_flow(page)
            assert not errors, f'page errors: {errors}'
            await browser.close()
    finally:
        stop(server); stop(vite); fake.shutdown()
        if created.exists(): created.unlink()
    print('e2e passed')

asyncio.run(main())
