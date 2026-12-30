"""Scripted positive browser fixture: proves class wiring, not model accuracy."""
import json,sys
from playwright.sync_api import sync_playwright,expect
with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page()
    def coco(ws):
        ws.send(json.dumps({"type":"ready","device":"test fixture","size":320}))
        seq=[0]
        def reply(_):
            seq[0]+=1
            ws.send(json.dumps({"type":"result","seq":seq[0],"boxes":[],"decode_ms":0,"preprocess_ms":0,"inference_ms":0,"postprocess_ms":0,"server_ms":0}))
        ws.on_message(reply)
    def hazard(ws):
        lane="extended" if "lane=extended" in ws.url else "road"
        ws.send(json.dumps({"type":"ready","lane":lane}))
        seq=[0]
        def reply(_):
            seq[0]+=1
            kinds=["pothole","road crack"] if lane=="road" else ["possible waterlogging","possible garbage"]
            ws.send(json.dumps({"type":"result","seq":seq[0],"boxes":[{"label":k,"score":.9,"box":[.1,.2,.4,.6]} for k in kinds],"inference_ms":10}))
        ws.on_message(reply)
    page.route_web_socket("**/api/live?**",coco)
    page.route_web_socket("**/api/live-hazards?**",hazard)
    page.goto("http://127.0.0.1:3000")
    page.get_by_role("button",name="Live Detection",exact=True).click()
    page.locator(".live-panel input[type=file]").set_input_files(sys.argv[1])
    page.get_by_text("Detection & viewing settings",exact=True).click()
    expect(page.get_by_label("Objects",exact=True).locator("option[value=\"possible garbage\"]")).to_have_text("Garbage (experimental)")
    page.get_by_label("Objects",exact=True).select_option("pothole")
    page.get_by_role("button",name="Start detection",exact=True).click()
    expect(page.get_by_text("Latest sampled frame",exact=False).first).to_be_visible(timeout=30000)
    expect(page.get_by_text("pothole: 1",exact=False).first).to_be_visible(timeout=30000)
    expect(page.get_by_text("possible waterlogging: 1",exact=False).first).to_be_visible(timeout=30000)
    expect(page.get_by_text("possible garbage: 1",exact=False).first).to_be_visible(timeout=30000)
    page.get_by_label("Objects",exact=True).select_option("possible garbage")
    page.get_by_role("button",name="Stop detection",exact=True).click()
    browser.close()
print("PASS scripted live pothole, crack and extended hazard UI wiring")
