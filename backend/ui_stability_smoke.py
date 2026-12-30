"""Browser layout + deterministic overlay rendering test.
The video is a generated test pattern and WS replies are scripted only in this test.
Not a detector accuracy or real-world dropout benchmark.
"""
import json, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

instrument = """() => {
  const originalClear=CanvasRenderingContext2D.prototype.clearRect;
  const originalStroke=CanvasRenderingContext2D.prototype.strokeRect;
  window.__trackPaint={seen:false,drawn:false,frames:0,blank:0,dropouts:0,previous:true};
  const overlay=c=>c.canvas.matches('.live-primary .live-stage canvas');
  CanvasRenderingContext2D.prototype.clearRect=function(...args){
    if(overlay(this)){const s=window.__trackPaint;if(s.seen){s.frames++;if(!s.drawn){s.blank++;if(s.previous)s.dropouts++}s.previous=s.drawn} s.drawn=false}
    return originalClear.apply(this,args)
  };
  CanvasRenderingContext2D.prototype.strokeRect=function(...args){
    if(overlay(this)){const s=window.__trackPaint;s.seen=true;s.drawn=true}
    return originalStroke.apply(this,args)
  };
}"""
with tempfile.TemporaryDirectory() as td:
    path=Path(td)/"layout-test.mp4"
    subprocess.run(["ffmpeg","-y","-loglevel","error","-f","lavfi","-i","testsrc2=size=320x180:rate=30:duration=12","-c:v","libx264","-pix_fmt","yuv420p",str(path)],check=True)
    with sync_playwright() as p:
        browser=p.chromium.launch()
        for name,width,height,moving in [("desktop",1440,900,True),("mobile",390,844,False)]:
            page=browser.new_page(viewport={"width":width,"height":height},device_scale_factor=1)
            page.add_init_script("("+instrument+")()")
            count=[0]
            def route(ws):
                ws.send(json.dumps({"type":"ready","device":"test fixture","size":320}))
                def response(raw):
                    i=count[0];count[0]+=1;step=i%30
                    missing=step in (5,6,15,22,23)
                    score=.35 if step in (9,10,18,26) else .83
                    # Stay inside video bounds even after many iterations.
                    shift=min(i,30)*.009 if moving else 0
                    boxes=[] if missing else [{"label":"car","score":score,"box":[.1+shift,.2,.3+shift,.55],"trackId":12}]
                    ws.send(json.dumps({"type":"result","seq":i+1,"boxes":boxes,"device":"test fixture","decode_ms":0,"preprocess_ms":0,"inference_ms":0,"postprocess_ms":0,"server_ms":0}))
                ws.on_message(response)
            page.route_web_socket("**/api/live?**",route)
            page.goto("http://127.0.0.1:3000")
            if name=="mobile":page.get_by_role("button",name="Menu",exact=True).click()
            page.get_by_role("button",name="Live Detection",exact=True).click()
            expect(page.get_by_role("heading",name="Real-time object preview")).to_be_visible()
            assert page.locator(".live-drawer").first.get_attribute("open") is None
            page.get_by_text("Detection & viewing settings",exact=True).click()
            expect(page.get_by_label("Model size",exact=True)).to_be_visible()
            expect(page.get_by_label("Show confidence",exact=True)).to_have_value("0.5")
            expect(page.get_by_label("Objects",exact=True).locator("option[value=pothole]")).to_have_text("Potholes")
            page.get_by_label("Potholes & road cracks",exact=True).uncheck()
            page.get_by_label("Extended hazard screening",exact=True).uncheck()
            page.get_by_text("Detection & viewing settings",exact=True).click()
            page.locator(".live-panel input[type=file]").set_input_files(str(path))
            page.get_by_role("button",name="Start detection",exact=True).click()
            expect(page.get_by_text("Detector ready",exact=False)).to_be_visible(timeout=30000)
            page.wait_for_function("window.__trackPaint.frames >= 110",timeout=15000)
            counts=page.evaluate("window.__trackPaint")
            assert count[0]>=30,count
            assert counts["dropouts"]==0 and counts["blank"]==0,counts
            primary=page.locator(".live-primary").bounding_box()
            side=page.locator(".live-side").bounding_box()
            ratio=primary["width"]/(primary["width"]+side["width"])
            if name=="desktop":
                assert side["x"]>primary["x"]+primary["width"] and .65<=ratio<=.75,(primary,side,ratio)
            else:
                assert side["y"]>=primary["y"]+primary["height"]-1,(primary,side)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 2")
            palette=page.locator(".analysis-shell").evaluate("(e)=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).color,getComputedStyle(e).getPropertyValue('--netra-accent').trim()]")
            assert palette==["rgb(15, 18, 22)","rgb(232, 234, 237)","#2DD4BF"],palette
            Path("ui-screenshots").mkdir(exist_ok=True)
            page.screenshot(path=f"ui-screenshots/{name}.png",full_page=True)
            print("UI_STABILITY",json.dumps({"viewport":name,"moving":moving,"synthetic_results":count[0],"paint":counts,"video_width_ratio":ratio,"palette":palette}),flush=True)
            page.get_by_role("button",name="Stop detection",exact=True).click()
            page.close()
        browser.close()
