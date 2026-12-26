"""Run against the local Compose frontend using Chromium."""
import subprocess,tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

with tempfile.TemporaryDirectory() as td:
    fixture=Path(td)/"browser-fixture.mp4"
    subprocess.run(["ffmpeg","-y","-loglevel","error","-f","lavfi","-i","color=c=black:s=320x240:r=10:d=2",
                    "-c:v","libx264","-pix_fmt","yuv420p",str(fixture)],check=True)
    with sync_playwright() as p:
        browser=p.chromium.launch()
        page=browser.new_page(accept_downloads=True)
        page.goto("http://127.0.0.1:3000")
        expect(page.get_by_text("Backend connected",exact=True)).to_be_visible(timeout=60000)
        expect(page.get_by_role("button",name="Netra Analysis",exact=True)).to_be_disabled()
        page.get_by_label('Bus registration number',exact=False).fill('BR 50 AB 1234')
        page.get_by_label('Latitude',exact=True).fill('26.1')
        page.get_by_label('Longitude',exact=True).fill('85.2')
        page.locator('input[type=file][multiple]').set_input_files(str(fixture))
        expect(page.get_by_label('Bus registration number',exact=False).last).to_have_value('BR 50 AB 1234')
        expect(page.get_by_label('Latitude (manual)',exact=True)).to_have_value('26.1')
        expect(page.get_by_text("browser-fixture.mp4",exact=True)).to_be_visible()
        page.get_by_role("button",name="Upload video",exact=True).click()
        expect(page.get_by_role("button",name="Netra Analysis",exact=True)).to_be_enabled(timeout=60000)
        page.get_by_role("button",name="Netra Analysis",exact=True).click()
        expect(page.get_by_role("heading",name="Model coverage")).to_be_visible(timeout=180000)
        expect(page.get_by_text("No detection models loaded.",exact=False)).to_be_visible()
        expect(page.get_by_text("Location not available",exact=True)).to_be_visible()
        expect(page.get_by_text("BR 50 AB 1234",exact=True)).to_be_visible()
        expect(page.get_by_text("Lat 26.100000 · Lon 85.200000",exact=True)).to_be_visible()
        for label in ["Annotated MP4","CSV report","PDF report"]:
            with page.expect_download() as download:
                page.get_by_role("link",name=label,exact=True).click()
            assert download.value.failure() is None,label
        page.get_by_role("button",name="Models",exact=True).click()
        expect(page.get_by_role("heading",name="Detector availability")).to_be_visible()
        page.get_by_role("button",name="History",exact=True).click()
        expect(page.get_by_role("button",name="browser-fixture.mp4",exact=False)).to_be_visible()
        page.get_by_role("button",name="Overview",exact=True).click()
        expect(page.get_by_text("Completed analyses",exact=True)).to_be_visible(timeout=60000)
        expect(page.get_by_text("Recorded GPS event map",exact=True)).to_be_visible()
        page.get_by_role("button",name="Fleet",exact=True).click()
        expect(page.get_by_text("BR 50 AB 1234",exact=True)).to_be_visible(timeout=60000)
        page.get_by_role("textbox",name="Search evidence").fill("unmatched-test")
        expect(page.get_by_text("No matching bus registrations",exact=False)).to_be_visible()
        browser.close()
print("PASS browser: upload, disabled/enabled analysis, history, no-model status, GPS absence, downloads, model page")
