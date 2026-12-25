#!/usr/bin/env python3
"""用 XTest 送出真正的鍵盤與滑鼠事件（只用於 Xvfb 虛擬畫面）。

xinput.py key Alt_L+j
xinput.py click <x> <y> [button]
xinput.py move <x> <y>
"""
import ctypes
import ctypes.util
import os
import sys
import time

# 避免誤送到使用者的桌面
if os.environ.get('HL_VIRTUAL_DISPLAY') != os.environ.get('DISPLAY'):
    sys.exit('只能在測試建立的虛擬畫面使用')

x11 = ctypes.CDLL(ctypes.util.find_library('X11'))
xtst = ctypes.CDLL(ctypes.util.find_library('Xtst'))
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XStringToKeysym.argtypes = [ctypes.c_char_p]
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XFlush.argtypes = [ctypes.c_void_p]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]

display = x11.XOpenDisplay(None)
if not display:
    sys.exit('無法連到虛擬畫面')


def flush():
    x11.XFlush(display)
    time.sleep(0.05)


action = sys.argv[1]
if action == 'key':
    codes = [x11.XKeysymToKeycode(display, x11.XStringToKeysym(name.encode())) for name in sys.argv[2].split('+')]
    for code in codes:
        xtst.XTestFakeKeyEvent(display, code, 1, 0)
        flush()
    for code in reversed(codes):
        xtst.XTestFakeKeyEvent(display, code, 0, 0)
        flush()
elif action == 'type':
    shift = x11.XKeysymToKeycode(display, x11.XStringToKeysym(b'Shift_L'))
    names = {'/': 'slash', '-': 'minus', '.': 'period', '_': 'underscore', ' ': 'space'}
    for char in sys.argv[2]:
        keysym = x11.XStringToKeysym(names.get(char, char).encode())
        if not keysym:
            sys.exit(f'無法輸入字元：{char!r}')
        code = x11.XKeysymToKeycode(display, keysym)
        shifted = char.isupper() or char == '_'
        if shifted:
            xtst.XTestFakeKeyEvent(display, shift, 1, 0)
        xtst.XTestFakeKeyEvent(display, code, 1, 0)
        xtst.XTestFakeKeyEvent(display, code, 0, 0)
        if shifted:
            xtst.XTestFakeKeyEvent(display, shift, 0, 0)
        x11.XFlush(display)
        time.sleep(0.02)
else:
    xtst.XTestFakeMotionEvent(display, -1, int(sys.argv[2]), int(sys.argv[3]), 0)
    flush()
    if action == 'click':
        button = int(sys.argv[4]) if len(sys.argv) > 4 else 1
        xtst.XTestFakeButtonEvent(display, button, 1, 0)
        flush()
        xtst.XTestFakeButtonEvent(display, button, 0, 0)
        flush()
