#!/usr/bin/env python3
"""本地静态服务器（多线程）。

单线程的 python3 -m http.server 在浏览器并发拉取多个脚本时
会丢连接 → 随机出现「某个 js 没加载成功」的白名单式随机失败。
这里用 ThreadingHTTPServer，避免测试假失败。
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial

if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
    root = sys.argv[2] if len(sys.argv) > 2 else '.'
    handler = partial(SimpleHTTPRequestHandler, directory=root)
    httpd = ThreadingHTTPServer(('127.0.0.1', port), handler)
    httpd.daemon_threads = True
    print(f'serving {root} on http://127.0.0.1:{port} (threaded)')
    httpd.serve_forever()
