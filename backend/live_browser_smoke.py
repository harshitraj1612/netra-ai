"""Browser playback + real WebSocket preview test with the traffic fixture."""
import json,sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page(accept_downloads=True)
    page.goto("http://127.0.0.1:3000")
    page.get_by_role("button",name="Live Detection",exact=True).click()
    expect(page.get_by_role("heading",name="Real-time object preview")).to_be_visible()
    page.locator(".live-panel input[type=file]").set_input_files(sys.argv[1])
    page.get_by_text("Detection & viewing settings",exact=True).click()
    page.get_by_label("Potholes & road cracks",exact=True).uncheck()
    page.get_by_label("Extended hazard screening",exact=True).uncheck()
    page.get_by_text("Performance details & export",exact=True).click()
    for size in ("640","320"):
        page.get_by_label("Model size",exact=True).select_option(size)
        page.get_by_role("button",name="Start detection",exact=True).click()
        expect(page.get_by_text("Detector ready",exact=False)).to_be_visible(timeout=120000)
        expect(page.get_by_role("button",name="Export performance JSON")).to_be_enabled(timeout=120000)
        # Allow several video callbacks and metric updates, including clip looping.
        page.wait_for_timeout(6000)
        page.get_by_role("button",name="Stop detection",exact=True).click()
        page.wait_for_timeout(300)
    with page.expect_download() as d:
        page.get_by_role("button",name="Export performance JSON").click()
    report=json.loads(Path(d.value.path()).read_text())
    for size in ("640","320"):
        s=report["measurements"][size]
        assert s["samples"]>0 and s["avgFps"]>0 and s["avgDetectFps"]>0 and s["mean"]["latency"]>0,s
        print("LIVE_BROWSER_PROFILE",json.dumps(s),flush=True)
    browser.close()
