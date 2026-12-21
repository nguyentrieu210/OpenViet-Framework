"""Use the same versioned browser kernel locally. Serve only the static engine."""
import os
from pathlib import Path
from threading import Thread
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, Error as BrowserError
from accelerator import AccelerationError


class Assets(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def translate_path(self, path):
        path = path.split("?")[0]
        if not path.startswith("/assets/websfm-192/"):
            return os.devnull
        return super().translate_path(path[len("/assets/websfm-192"):])


def reconstruct(images, gpu, progress):
    root = Path(os.environ.get("FLYCAM_WEBSFM", Path(__file__).parent / "assets/websfm-192")).resolve()
    if not (root / "run.html").is_file():
        raise FileNotFoundError(root / "run.html")
    options = {}
    if os.getenv("FLYCAM_CHROMIUM"):
        options["executable_path"] = os.environ["FLYCAM_CHROMIUM"]
    elif os.name == "nt":
        options["channel"] = "msedge"
    stages = ["Tìm đặc trưng", "Ghép cặp", "Căn ảnh"]
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Assets, directory=str(root))) as http:
        Thread(target=http.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(**options, args=[] if gpu else ["--disable-gpu"])
                page = browser.new_page()
                page.goto(f"http://127.0.0.1:{http.server_port}/assets/websfm-192/run.html")
                page.evaluate("document.body.insertAdjacentHTML('beforeend','<input type=file multiple>')")
                page.set_input_files("input", sorted(images.glob("*.jpg")))
                page.expose_function("tell", lambda n: progress(stages[n], [12, 24, 38][n]))
                result = page.evaluate("""async gpu=>{
                  let n=0
                  const {rec,usedGpu}=await window.runFlight({files:[...document.querySelector('input').files],
                    epsg:32648,ram:2,gpu,signal:new AbortController().signal,notify:()=>window.tell(n++)})
                  return {camera:rec.camera, usedGpu,
                    images:rec.images.filter(i=>i.registered).map(i=>({...i,R:Array.from(i.R)})),
                    points:rec.points.map(p=>[...p.xyz,...p.color]),
                    pairs:new Set(rec.points.flatMap(p=>p.track.slice(1).map(t=>p.track[0][0]+'-'+t[0]))).size,
                    error:rec.points.reduce((a,p)=>a+p.error,0)/rec.points.length}
                }""", gpu)
                browser.close()
                return result
        except BrowserError as exc:
            if gpu:
                raise AccelerationError() from exc
            raise ValueError("Không ghép được ảnh. " + str(exc).splitlines()[0]) from exc
        finally:
            http.shutdown()
