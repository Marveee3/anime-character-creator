from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

# Локальный dev-сервер без кэша — чтобы localhost никогда не отдавал устаревшее.
class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, *a):
        pass

if __name__ == "__main__":
    ThreadingHTTPServer(("", 8123), NoCacheHandler).serve_forever()
