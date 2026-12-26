"""Actual browser benchmark on the same real video with hazard lanes off/on.
No claim of pothole recall: traffic fixture is not a labeled hazard dataset.
"""
import json,sys
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as p:
    browser=p.chromium.launch()
    for enabled in (False,True):
        page=browser.new_page(accept_downloads=True)
        page.goto("http://127.0.0.1:3000")
        page.get_by_role("button",name="Live Detection",exact=True).click()
        page.locator(".live-panel input[type=file]").set_input_files(sys.argv[1])
        page.get_by_text("Detection & viewing settings",exact=True).click()
        expect(page.get_by_label("Objects",exact=True).locator("option[value=pothole]")).to_have_text("Potholes")
        page.get_by_label("Potholes & road cracks",exact=True).set_checked(enabled)
        page.get_by_label("Extended hazard screening",exact=True).set_checked(enabled)
        page.get_by_text("Performance details & export",exact=True).click()
        page.get_by_role("button",name="Start detection",exact=True).click()
        expect(page.get_by_text("Detector ready",exact=False)).to_be_visible(timeout=120000)
        if enabled:
            page.wait_for_function("document.querySelectorAll('.live-side-card')[1]?.innerText.match(/samples\\/s/g)?.length === 2",timeout=120000)
        expect(page.get_by_role("button",name="Export performance JSON")).to_be_enabled(timeout=120000)
        page.wait_for_timeout(10000)
        with page.expect_download() as d:
            page.get_by_role("button",name="Export performance JSON").click()
        report=json.loads(Path(d.value.path()).read_text())
        s=report["measurements"]["320"];h=report["hazards"]
        assert s["samples"]>0 and s["avgFps"]>0 and s["avgDetectFps"]>0,s
        if enabled: assert all(h[k]["samples"]>0 and h[k]["meanInference"]>0 for k in ("road","extended")),h
        print("LIVE_HAZARD_PROFILE",json.dumps({"hazards_enabled":enabled,"video":s,"hazards":h}),flush=True)
        page.get_by_role("button",name="Stop detection",exact=True).click()
        page.close()
    browser.close()
