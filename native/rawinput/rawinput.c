// Raw Input for GlassKeys: mouse motion, keys, buttons and wheel without hooks,
// plus the foreground process name. Adapted from KeyCast (GPL-3.0-or-later,
// https://github.com/yzRobo/KeyCast), changed for GlassKeys in 2026-11.
// N-API is resolved at runtime, so mingw builds it without node.lib.

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <js_native_api_types.h>
#include <node_api_types.h>

#ifndef NAPI_AUTO_LENGTH
#define NAPI_AUTO_LENGTH SIZE_MAX
#endif
#define NAPI_FNS(X) \
  X(napi_status, napi_create_function, (napi_env, const char*, size_t, napi_callback, void*, napi_value*)) \
  X(napi_status, napi_set_named_property, (napi_env, napi_value, const char*, napi_value)) \
  X(napi_status, napi_create_object, (napi_env, napi_value*)) \
  X(napi_status, napi_create_int32, (napi_env, int32_t, napi_value*)) \
  X(napi_status, napi_get_boolean, (napi_env, bool, napi_value*)) \
  X(napi_status, napi_get_undefined, (napi_env, napi_value*)) \
  X(napi_status, napi_get_null, (napi_env, napi_value*)) \
  X(napi_status, napi_create_string_utf8, (napi_env, const char*, size_t, napi_value*)) \
  X(napi_status, napi_create_string_latin1, (napi_env, const char*, size_t, napi_value*)) \
  X(napi_status, napi_get_cb_info, (napi_env, napi_callback_info, size_t*, napi_value*, napi_value*, void**)) \
  X(napi_status, napi_typeof, (napi_env, napi_value, napi_valuetype*)) \
  X(napi_status, napi_create_threadsafe_function, (napi_env, napi_value, napi_value, napi_value, size_t, size_t, void*, napi_finalize, void*, napi_threadsafe_function_call_js, napi_threadsafe_function*)) \
  X(napi_status, napi_call_threadsafe_function, (napi_threadsafe_function, void*, napi_threadsafe_function_call_mode)) \
  X(napi_status, napi_release_threadsafe_function, (napi_threadsafe_function, napi_threadsafe_function_release_mode)) \
  X(napi_status, napi_unref_threadsafe_function, (napi_env, napi_threadsafe_function)) \
  X(napi_status, napi_call_function, (napi_env, napi_value, napi_value, size_t, const napi_value*, napi_value*)) \
  X(napi_status, napi_create_array_with_length, (napi_env, size_t, napi_value*)) \
  X(napi_status, napi_set_element, (napi_env, napi_value, uint32_t, napi_value)) \
  X(napi_status, napi_create_uint32, (napi_env, uint32_t, napi_value*)) \
  X(napi_status, napi_get_value_int32, (napi_env, napi_value, int32_t*)) \
  X(napi_status, napi_get_value_bool, (napi_env, napi_value, bool*)) \
  X(napi_status, napi_get_value_string_utf8, (napi_env, napi_value, char*, size_t, size_t*))

#define DECLARE_FN(ret, name, args) typedef ret (*name##_t) args; static name##_t p_##name;
NAPI_FNS(DECLARE_FN)

static int ResolveNapi(void) {
  HMODULE mods[3] = { GetModuleHandleW(NULL), GetModuleHandleW(L"node.dll"), GetModuleHandleW(L"libnode.dll") };
  for (int i = 0; i < 3; i++) {
    HMODULE m = mods[i];
    if (!m || !GetProcAddress(m, "napi_create_function")) continue;
#define LOAD_FN(ret, name, args) p_##name = (name##_t)(void*)GetProcAddress(m, #name); if (!p_##name) return 0;
    NAPI_FNS(LOAD_FN)
    return 1;
  }
  return 0;
}

static HANDLE g_thread = NULL;
static DWORD g_threadId = 0;
static HWND g_hwnd = NULL;
static HANDLE g_ready = NULL;
static volatile LONG g_ok = 0;
static volatile LONG g_dx = 0;
static volatile LONG g_dy = 0;
static volatile LONG g_armed = 1;          // 1 = notify JS on the next motion packet
static volatile LONG g_keysArmed = 1;      // 1 = notify JS on the next key/button event
static volatile LONG g_motionOn = 1;       // accumulate motion only while shown
static LONG g_wantKeys = 0;                // capture keyboard/buttons/wheel too
static napi_threadsafe_function g_tsfn = NULL;

// Event queue (raw input thread -> JS). Packed uint32:
//   bits 0-7 scan code, bit 8 E0 prefix, bits 9-16 virtual key, bit 17 down,
//   bits 24-27 kind (1 key, 2 mouse button 1-5 in bits 0-7, 3 wheel: 1 up 2 down)
#define QCAP 4096  // over a second of a 1000-clicks-a-second clicker while JS is busy
static uint32_t g_q[QCAP];
static unsigned g_qLen = 0;
static CRITICAL_SECTION g_qLock;
static LONG g_qInit = 0;
static int g_skipPause = 0;

#define WAKE_MOTION ((void*)1)
#define WAKE_KEYS ((void*)2)

static volatile LONG g_nFull;

static void Push(uint32_t v) {
  EnterCriticalSection(&g_qLock);
  if (g_qLen < QCAP) g_q[g_qLen++] = v;
  else InterlockedIncrement(&g_nFull);
  LeaveCriticalSection(&g_qLock);
  if (g_tsfn && InterlockedExchange(&g_keysArmed, 0) == 1) {
    p_napi_call_threadsafe_function(g_tsfn, WAKE_KEYS, napi_tsfn_nonblocking);
  }
}

static void OnKeyboard(const RAWKEYBOARD* k) {
  USHORT sc = k->MakeCode, fl = k->Flags;
  if (fl & RI_KEY_E1) { g_skipPause = 1; return; }          // Pause sends E1 1D 45
  if (g_skipPause && sc == 0x45) { g_skipPause = 0; return; }
  g_skipPause = 0;
  if ((fl & RI_KEY_E0) && (sc == 0x2A || sc == 0x36)) return;  // fake shifts
  if (sc == 0 || sc > 0xFF || k->VKey == 0xFF) return;
  uint32_t v = (uint32_t)(sc & 0xFF) | ((fl & RI_KEY_E0) ? 0x100u : 0u) | ((uint32_t)(k->VKey & 0xFF) << 9) |
               ((fl & RI_KEY_BREAK) ? 0u : (1u << 17)) | (1u << 24);
  Push(v);
}

static void OnMouseButtons(USHORT f, USHORT data) {
  static const USHORT downs[5] = { RI_MOUSE_BUTTON_1_DOWN, RI_MOUSE_BUTTON_2_DOWN, RI_MOUSE_BUTTON_3_DOWN, RI_MOUSE_BUTTON_4_DOWN, RI_MOUSE_BUTTON_5_DOWN };
  static const USHORT ups[5] = { RI_MOUSE_BUTTON_1_UP, RI_MOUSE_BUTTON_2_UP, RI_MOUSE_BUTTON_3_UP, RI_MOUSE_BUTTON_4_UP, RI_MOUSE_BUTTON_5_UP };
  for (uint32_t b = 0; b < 5; b++) {
    if (f & downs[b]) Push((b + 1) | (1u << 17) | (2u << 24));
    if (f & ups[b]) Push((b + 1) | (2u << 24));
  }
  if (f & RI_MOUSE_WHEEL) {
    SHORT d = (SHORT)data;
    if (d != 0) Push((d > 0 ? 1u : 2u) | (1u << 17) | (3u << 24));
  }
}

static const wchar_t CLASS_NAME[] = L"GlassKeysRawInput";

// Counts for the input check (stats()): left-button presses Windows reported, packets
// that could not be read, events dropped because the queue was full.
static volatile LONG g_nDown = 0, g_nUnread = 0;

static void OnRaw(const RAWINPUT* raw) {
  if (raw->header.dwType == RIM_TYPEMOUSE) {
    if (raw->data.mouse.usButtonFlags & RI_MOUSE_BUTTON_1_DOWN) InterlockedIncrement(&g_nDown);
    if (g_wantKeys && raw->data.mouse.usButtonFlags) OnMouseButtons(raw->data.mouse.usButtonFlags, raw->data.mouse.usButtonData);
    LONG x = raw->data.mouse.lLastX, y = raw->data.mouse.lLastY;
    if (!(raw->data.mouse.usFlags & MOUSE_MOVE_ABSOLUTE) && (x || y) && g_motionOn) {
      InterlockedExchangeAdd(&g_dx, x);
      InterlockedExchangeAdd(&g_dy, y);
      // Wake JS once per read cycle; it re-arms by calling getDelta().
      if (g_tsfn && InterlockedExchange(&g_armed, 0) == 1) {
        p_napi_call_threadsafe_function(g_tsfn, WAKE_MOTION, napi_tsfn_nonblocking);
      }
    }
  } else if (raw->header.dwType == RIM_TYPEKEYBOARD && g_wantKeys) {
    OnKeyboard(&raw->data.keyboard);
  }
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_INPUT: {
      union { RAWINPUT raw; BYTE bytes[sizeof(RAWINPUT) + 64]; } one;
      UINT size = sizeof(one);
      if (GetRawInputData((HRAWINPUT)lParam, RID_INPUT, &one, &size, sizeof(RAWINPUTHEADER)) != (UINT)-1) OnRaw(&one.raw);
      else InterlockedIncrement(&g_nUnread);
      // A burst: take everything else that is waiting in one go.
      static union { RAWINPUT raw; BYTE bytes[64 * sizeof(RAWINPUT)]; } many;
      for (;;) {
        size = sizeof(many);
        UINT n = GetRawInputBuffer(&many.raw, &size, sizeof(RAWINPUTHEADER));
        if (n == 0 || n == (UINT)-1) break;
        const RAWINPUT* r = &many.raw;
        for (UINT i = 0; i < n; i++) {
          OnRaw(r);
          r = (const RAWINPUT*)(((ULONG_PTR)r + r->header.dwSize + 7) & ~(ULONG_PTR)7);
        }
      }
      return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
    case WM_CLOSE:
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

static DWORD WINAPI ThreadProc(LPVOID param) {
  (void)param;
  HINSTANCE inst = GetModuleHandleW(NULL);
  WNDCLASSEXW wc;
  ZeroMemory(&wc, sizeof(wc));
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = WndProc;
  wc.hInstance = inst;
  wc.lpszClassName = CLASS_NAME;
  if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
    SetEvent(g_ready);
    return 0;
  }
  HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, inst, NULL);
  if (!hwnd) {
    SetEvent(g_ready);
    return 0;
  }
  RAWINPUTDEVICE rid[2];
  rid[0].usUsagePage = 0x01;  // generic desktop
  rid[0].usUsage = 0x02;      // mouse
  rid[0].dwFlags = RIDEV_INPUTSINK;
  rid[0].hwndTarget = hwnd;
  rid[1].usUsagePage = 0x01;
  rid[1].usUsage = 0x06;      // keyboard
  rid[1].dwFlags = RIDEV_INPUTSINK;
  rid[1].hwndTarget = hwnd;
  UINT count = g_wantKeys ? 2 : 1;
  if (!RegisterRawInputDevices(rid, count, sizeof(RAWINPUTDEVICE))) {
    DestroyWindow(hwnd);
    SetEvent(g_ready);
    return 0;
  }
  g_hwnd = hwnd;
  InterlockedExchange(&g_ok, 1);
  SetEvent(g_ready);

  SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);  // asleep until input arrives
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  for (UINT i = 0; i < count; i++) {
    rid[i].dwFlags = RIDEV_REMOVE;
    rid[i].hwndTarget = NULL;
  }
  RegisterRawInputDevices(rid, count, sizeof(RAWINPUTDEVICE));
  g_hwnd = NULL;
  return 0;
}

static void ReleaseTsfn(void) {
  if (g_tsfn) {
    p_napi_release_threadsafe_function(g_tsfn, napi_tsfn_abort);
    g_tsfn = NULL;
  }
}

static void CallJs(napi_env env, napi_value fn, void* ctx, void* data) {
  (void)ctx;
  if (!env || !fn) return;
  napi_value undef, arg;
  p_napi_get_undefined(env, &undef);
  p_napi_create_int32(env, data == WAKE_KEYS ? 2 : 1, &arg);
  p_napi_call_function(env, undef, fn, 1, &arg, NULL);
}

// start(onWake?, captureKeys?) -> boolean. onWake(1) = motion arrived since the
// last getDelta(); onWake(2) = key/button/wheel events are queued, call drain().
static napi_value Start(napi_env env, napi_callback_info info) {
  napi_value result;
  if (g_thread != NULL) {
    p_napi_get_boolean(env, true, &result);
    return result;
  }
  size_t argc = 2;
  napi_value argv[2];
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  bool keys = false;
  if (argc >= 2) p_napi_get_value_bool(env, argv[1], &keys);
  g_wantKeys = keys ? 1 : 0;
  if (InterlockedExchange(&g_qInit, 1) == 0) InitializeCriticalSection(&g_qLock);
  g_qLen = 0;
  InterlockedExchange(&g_keysArmed, 1);
  if (argc >= 1) {
    napi_valuetype t;
    p_napi_typeof(env, argv[0], &t);
    if (t == napi_function) {
      napi_value name;
      p_napi_create_string_utf8(env, "glasskeys-rawinput", NAPI_AUTO_LENGTH, &name);
      if (p_napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, CallJs, &g_tsfn) == napi_ok) {
        p_napi_unref_threadsafe_function(env, g_tsfn);  // never keeps the process alive
      } else {
        g_tsfn = NULL;
      }
    }
  }
  InterlockedExchange(&g_dx, 0);
  InterlockedExchange(&g_dy, 0);
  InterlockedExchange(&g_armed, 1);
  InterlockedExchange(&g_ok, 0);
  g_ready = CreateEventW(NULL, TRUE, FALSE, NULL);
  g_thread = CreateThread(NULL, 0, ThreadProc, NULL, 0, &g_threadId);
  BOOL ok = FALSE;
  if (g_thread != NULL && WaitForSingleObject(g_ready, 3000) == WAIT_OBJECT_0) {
    ok = (InterlockedCompareExchange(&g_ok, 0, 0) == 1);
  }
  CloseHandle(g_ready);
  g_ready = NULL;
  if (!ok) {
    if (g_thread != NULL) {
      WaitForSingleObject(g_thread, 1000);
      CloseHandle(g_thread);
      g_thread = NULL;
    }
    ReleaseTsfn();
  }
  p_napi_get_boolean(env, ok, &result);
  return result;
}

static napi_value Stop(napi_env env, napi_callback_info info) {
  (void)info;
  if (g_thread != NULL) {
    if (g_hwnd != NULL) PostMessageW(g_hwnd, WM_CLOSE, 0, 0);
    else PostThreadMessageW(g_threadId, WM_QUIT, 0, 0);
    WaitForSingleObject(g_thread, 2000);  // bounded: never hangs app quit
    CloseHandle(g_thread);
    g_thread = NULL;
  }
  ReleaseTsfn();
  InterlockedExchange(&g_dx, 0);
  InterlockedExchange(&g_dy, 0);
  napi_value undef;
  p_napi_get_undefined(env, &undef);
  return undef;
}

// getDelta() -> {dx, dy}: read and reset the summed motion, re-arm the wake.
static napi_value GetDelta(napi_env env, napi_callback_info info) {
  (void)info;
  LONG dx = InterlockedExchange(&g_dx, 0);
  LONG dy = InterlockedExchange(&g_dy, 0);
  InterlockedExchange(&g_armed, 1);
  napi_value obj, vx, vy;
  p_napi_create_object(env, &obj);
  p_napi_create_int32(env, (int32_t)dx, &vx);
  p_napi_create_int32(env, (int32_t)dy, &vy);
  p_napi_set_named_property(env, obj, "dx", vx);
  p_napi_set_named_property(env, obj, "dy", vy);
  return obj;
}

// stats() -> [left presses seen, packets not read, events dropped], for the input check.
static napi_value Stats(napi_env env, napi_callback_info info) {
  (void)info;
  LONG n[3] = { g_nDown, g_nUnread, g_nFull };
  napi_value arr, v;
  p_napi_create_array_with_length(env, 3, &arr);
  for (uint32_t i = 0; i < 3; i++) {
    p_napi_create_uint32(env, (uint32_t)n[i], &v);
    p_napi_set_element(env, arr, i, v);
  }
  return arr;
}

// drain() -> [packed events]: everything queued since the last drain.
static napi_value Drain(napi_env env, napi_callback_info info) {
  (void)info;
  uint32_t local[QCAP];
  unsigned n = 0;
  InterlockedExchange(&g_keysArmed, 1);
  if (g_qInit) {
    EnterCriticalSection(&g_qLock);
    n = g_qLen;
    memcpy(local, g_q, n * sizeof(uint32_t));
    g_qLen = 0;
    LeaveCriticalSection(&g_qLock);
  }
  napi_value arr, v;
  p_napi_create_array_with_length(env, n, &arr);
  for (unsigned i = 0; i < n; i++) {
    p_napi_create_uint32(env, local[i], &v);
    p_napi_set_element(env, arr, i, v);
  }
  return arr;
}

static napi_value SetMotion(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  bool on = false;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc >= 1) p_napi_get_value_bool(env, argv[0], &on);
  InterlockedExchange(&g_motionOn, on ? 1 : 0);
  if (!on) {
    InterlockedExchange(&g_dx, 0);
    InterlockedExchange(&g_dy, 0);
  }
  napi_value undef;
  p_napi_get_undefined(env, &undef);
  return undef;
}

static int32_t ArgInt(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  int32_t v = 0;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc >= 1) p_napi_get_value_int32(env, argv[0], &v);
  return v;
}

// keyState(vk) -> 1 down, 0 up, -1 when the lock screen or a UAC prompt has the
// input (its own desktop, where nothing reaches us).
static napi_value KeyState(napi_env env, napi_callback_info info) {
  int32_t vk = ArgInt(env, info), state = -1;
  HDESK desk = OpenInputDesktop(0, FALSE, DESKTOP_READOBJECTS);
  if (desk) {
    CloseDesktop(desk);
    state = (GetAsyncKeyState(vk) & 0x8000) ? 1 : 0;
  }
  napi_value out;
  p_napi_create_int32(env, state, &out);
  return out;
}

// keyChar(vk) -> the character printed on that key in the user's keyboard layout
// (code point), 0 = none. Dead keys give their accent.
static napi_value KeyChar(napi_env env, napi_callback_info info) {
  HKL layout = GetKeyboardLayout(0);
  HWND fg = GetForegroundWindow();
  if (fg) {
    HKL l = GetKeyboardLayout(GetWindowThreadProcessId(fg, NULL));
    if (l) layout = l;
  }
  napi_value out;
  p_napi_create_int32(env, (int32_t)(MapVirtualKeyExW((UINT)ArgInt(env, info), 2 /* MAPVK_VK_TO_CHAR */, layout) & 0xFFFF), &out);
  return out;
}

// foregroundProcess() -> "game.exe" (lowercase basename) or null.
static napi_value ForegroundProcess(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value out;
  HWND fg = GetForegroundWindow();
  DWORD pid = 0;
  if (fg) GetWindowThreadProcessId(fg, &pid);
  if (pid) {
    HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (h) {
      wchar_t path[MAX_PATH * 2];
      DWORD len = MAX_PATH * 2;
      BOOL got = QueryFullProcessImageNameW(h, 0, path, &len);
      CloseHandle(h);
      if (got && len > 0) {
        wchar_t* base = path;
        for (DWORD i = 0; i < len; i++) if (path[i] == L'\\' || path[i] == L'/') base = path + i + 1;
        CharLowerW(base);
        char utf8[MAX_PATH * 4];
        int n = WideCharToMultiByte(CP_UTF8, 0, base, -1, utf8, sizeof(utf8), NULL, NULL);
        if (n > 1) {
          p_napi_create_string_utf8(env, utf8, (size_t)(n - 1), &out);
          return out;
        }
      }
    }
  }
  p_napi_get_null(env, &out);
  return out;
}

// ---- Shell: tray icon, its menu and global hotkeys, on their own thread. Lets the
// background process run as plain Node (no Chromium) and still live in the tray.
// Events to JS, packed int: kind * 65536 + id. 1 = tray click, 2 = menu item id, 3 = hotkey id.

#define SHELL_TRAY_MSG (WM_APP + 1)
#define SHELL_APPLY_HOTKEYS (WM_APP + 2)
#define SHELL_SET_TIP (WM_APP + 3)
#define SHELL_MAX_HOTKEYS 16

static HANDLE s_thread = NULL;
static HWND s_hwnd = NULL;
static HANDLE s_ready = NULL;
static volatile LONG s_state = 0;  // 0 failed, 1 window only, 2 window + tray icon
static napi_threadsafe_function s_tsfn = NULL;
static UINT s_taskbarCreated = 0;
static wchar_t s_icon[MAX_PATH * 2];
static wchar_t s_tip[128];
static CRITICAL_SECTION s_lock;
static LONG s_lockInit = 0;
static wchar_t* s_menu = NULL;     // spec lines: flags \t id \t label
static char s_hotkeys[512];        // "id,mods,vk;..."
static int s_hotkeyIds[SHELL_MAX_HOTKEYS];
static int s_hotkeyCount = 0;

static wchar_t* Utf8ToWide(const char* s) {
  int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
  if (n <= 0) return NULL;
  wchar_t* w = (wchar_t*)HeapAlloc(GetProcessHeap(), 0, (size_t)n * sizeof(wchar_t));
  if (w) MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n);
  return w;
}

static char* ArgString(napi_env env, napi_value v) {
  size_t len = 0;
  if (p_napi_get_value_string_utf8(env, v, NULL, 0, &len) != napi_ok) return NULL;
  char* buf = (char*)HeapAlloc(GetProcessHeap(), 0, len + 1);
  if (buf) p_napi_get_value_string_utf8(env, v, buf, len + 1, &len);
  return buf;
}

static void ShellEmit(int kind, int id) {
  if (s_tsfn) p_napi_call_threadsafe_function(s_tsfn, (void*)(intptr_t)(kind * 65536 + id), napi_tsfn_nonblocking);
}

static BOOL TrayAdd(HWND hwnd) {
  NOTIFYICONDATAW nid;
  ZeroMemory(&nid, sizeof(nid));
  nid.cbSize = sizeof(nid);
  nid.hWnd = hwnd;
  nid.uID = 1;
  nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
  nid.uCallbackMessage = SHELL_TRAY_MSG;
  nid.hIcon = (HICON)LoadImageW(NULL, s_icon, IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_LOADFROMFILE);
  if (!nid.hIcon) nid.hIcon = LoadIconW(NULL, (LPCWSTR)IDI_APPLICATION);
  lstrcpynW(nid.szTip, s_tip, 128);
  return Shell_NotifyIconW(NIM_ADD, &nid);
}

static void TrayRemove(HWND hwnd) {
  NOTIFYICONDATAW nid;
  ZeroMemory(&nid, sizeof(nid));
  nid.cbSize = sizeof(nid);
  nid.hWnd = hwnd;
  nid.uID = 1;
  Shell_NotifyIconW(NIM_DELETE, &nid);
}

// Builds a popup menu from the spec. Flags: '-' separator, 'c' checked, 'r' radio mark,
// 'd' disabled, 'b' bold (default), '>' opens a submenu titled label, '<' closes it.
static HMENU BuildMenu(void) {
  HMENU stack[4];
  int depth = 0;
  stack[0] = CreatePopupMenu();
  EnterCriticalSection(&s_lock);
  wchar_t* line = s_menu;
  while (line && *line) {
    wchar_t* end = wcschr(line, L'\n');
    if (end) *end = 0;
    wchar_t* t1 = wcschr(line, L'\t');
    wchar_t* t2 = t1 ? wcschr(t1 + 1, L'\t') : NULL;
    if (t1 && t2) {
      *t1 = 0; *t2 = 0;
      const wchar_t* flags = line;
      UINT id = (UINT)_wtoi(t1 + 1);
      const wchar_t* label = t2 + 1;
      HMENU m = stack[depth];
      if (wcschr(flags, L'-')) {
        AppendMenuW(m, MF_SEPARATOR, 0, NULL);
      } else if (wcschr(flags, L'>') && depth < 3) {
        HMENU sub = CreatePopupMenu();
        AppendMenuW(m, MF_POPUP | MF_STRING, (UINT_PTR)sub, label);
        stack[++depth] = sub;
      } else if (wcschr(flags, L'<')) {
        if (depth > 0) depth--;
      } else {
        UINT f = MF_STRING;
        if (wcschr(flags, L'c')) f |= MF_CHECKED;
        if (wcschr(flags, L'd')) f |= MF_GRAYED;
        AppendMenuW(m, f, id, label);
        if (wcschr(flags, L'r')) {
          MENUITEMINFOW mi;
          ZeroMemory(&mi, sizeof(mi));
          mi.cbSize = sizeof(mi);
          mi.fMask = MIIM_FTYPE;
          mi.fType = MFT_STRING | MFT_RADIOCHECK;
          SetMenuItemInfoW(m, id, FALSE, &mi);
        }
        if (wcschr(flags, L'b')) SetMenuDefaultItem(m, id, FALSE);
      }
      *t1 = L'\t'; *t2 = L'\t';
    }
    if (end) { *end = L'\n'; line = end + 1; } else break;
  }
  LeaveCriticalSection(&s_lock);
  return stack[0];
}

static void ApplyHotkeys(HWND hwnd) {
  for (int i = 0; i < s_hotkeyCount; i++) UnregisterHotKey(hwnd, s_hotkeyIds[i]);
  s_hotkeyCount = 0;
  char spec[512];
  EnterCriticalSection(&s_lock);
  lstrcpynA(spec, s_hotkeys, sizeof(spec));
  LeaveCriticalSection(&s_lock);
  char* p = spec;
  while (*p && s_hotkeyCount < SHELL_MAX_HOTKEYS) {
    int id = 0, mods = 0, vk = 0;
    if (sscanf(p, "%d,%d,%d", &id, &mods, &vk) == 3 && id > 0 && vk > 0) {
      if (RegisterHotKey(hwnd, id, (UINT)mods | 0x4000 /* MOD_NOREPEAT */, (UINT)vk)) s_hotkeyIds[s_hotkeyCount++] = id;
      else ShellEmit(4, id);  // taken by another app
    }
    char* semi = strchr(p, ';');
    if (!semi) break;
    p = semi + 1;
  }
}

static LRESULT CALLBACK ShellProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  if (msg == SHELL_TRAY_MSG) {
    UINT ev = LOWORD(lParam);
    if (ev == WM_LBUTTONUP) {
      ShellEmit(1, 0);
    } else if (ev == WM_RBUTTONUP || ev == WM_CONTEXTMENU) {
      POINT pt;
      GetCursorPos(&pt);
      HMENU menu = BuildMenu();
      SetForegroundWindow(hwnd);  // so the menu closes when you click elsewhere
      UINT cmd = (UINT)TrackPopupMenu(menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, pt.x, pt.y, 0, hwnd, NULL);
      PostMessageW(hwnd, WM_NULL, 0, 0);
      DestroyMenu(menu);
      if (cmd) ShellEmit(2, (int)cmd);
    }
    return 0;
  }
  if (msg == s_taskbarCreated && s_taskbarCreated) {  // Explorer restarted: the icon is gone
    TrayAdd(hwnd);
    return 0;
  }
  switch (msg) {
    case WM_HOTKEY:
      ShellEmit(3, (int)wParam);
      return 0;
    case WM_COMMAND:  // also used by tests: PostMessage(WM_COMMAND, id)
      if (LOWORD(wParam)) ShellEmit(2, LOWORD(wParam));
      return 0;
    case SHELL_APPLY_HOTKEYS:
      ApplyHotkeys(hwnd);
      return 0;
    case SHELL_SET_TIP: {
      NOTIFYICONDATAW nid;
      ZeroMemory(&nid, sizeof(nid));
      nid.cbSize = sizeof(nid);
      nid.hWnd = hwnd;
      nid.uID = 1;
      nid.uFlags = NIF_TIP;
      EnterCriticalSection(&s_lock);
      lstrcpynW(nid.szTip, s_tip, 128);
      LeaveCriticalSection(&s_lock);
      Shell_NotifyIconW(NIM_MODIFY, &nid);
      return 0;
    }
    case WM_CLOSE:
      for (int i = 0; i < s_hotkeyCount; i++) UnregisterHotKey(hwnd, s_hotkeyIds[i]);
      s_hotkeyCount = 0;
      TrayRemove(hwnd);
      DestroyWindow(hwnd);
      return 0;
    case WM_DESTROY:
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

static DWORD WINAPI ShellThread(LPVOID param) {
  (void)param;
  HINSTANCE inst = GetModuleHandleW(NULL);
  WNDCLASSEXW wc;
  ZeroMemory(&wc, sizeof(wc));
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = ShellProc;
  wc.hInstance = inst;
  wc.lpszClassName = L"GlassKeysShell";
  if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
    SetEvent(s_ready);
    return 0;
  }
  // A real (never shown) top-level window: a message-only one can't own a popup menu.
  HWND hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, wc.lpszClassName, L"GlassKeys", WS_POPUP, 0, 0, 0, 0, NULL, NULL, inst, NULL);
  if (!hwnd) {
    SetEvent(s_ready);
    return 0;
  }
  s_taskbarCreated = RegisterWindowMessageW(L"TaskbarCreated");
  s_hwnd = hwnd;
  InterlockedExchange(&s_state, TrayAdd(hwnd) ? 2 : 1);
  ApplyHotkeys(hwnd);
  SetEvent(s_ready);
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  s_hwnd = NULL;
  return 0;
}

static void CallShellJs(napi_env env, napi_value fn, void* ctx, void* data) {
  (void)ctx;
  if (!env || !fn) return;
  napi_value undef, arg;
  p_napi_get_undefined(env, &undef);
  p_napi_create_int32(env, (int32_t)(intptr_t)data, &arg);
  p_napi_call_function(env, undef, fn, 1, &arg, NULL);
}

static void ShellLockInit(void) {
  if (InterlockedCompareExchange(&s_lockInit, 1, 0) == 0) InitializeCriticalSection(&s_lock);
}

// shellStart(onEvent, iconPath, tooltip) -> 0 failed, 1 window only (no tray icon), 2 ok.
static napi_value ShellStart(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3], result;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  ShellLockInit();
  if (s_thread == NULL && argc >= 3) {
    char* icon = ArgString(env, argv[1]);
    char* tip = ArgString(env, argv[2]);
    wchar_t* wi = icon ? Utf8ToWide(icon) : NULL;
    wchar_t* wt = tip ? Utf8ToWide(tip) : NULL;
    lstrcpynW(s_icon, wi ? wi : L"", MAX_PATH * 2);
    lstrcpynW(s_tip, wt ? wt : L"", 128);
    if (icon) HeapFree(GetProcessHeap(), 0, icon);
    if (tip) HeapFree(GetProcessHeap(), 0, tip);
    if (wi) HeapFree(GetProcessHeap(), 0, wi);
    if (wt) HeapFree(GetProcessHeap(), 0, wt);
    napi_value name;
    p_napi_create_string_utf8(env, "glasskeys-shell", NAPI_AUTO_LENGTH, &name);
    // Unlike the input wake, this one keeps the process alive: the tray is the app.
    if (p_napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, CallShellJs, &s_tsfn) != napi_ok) s_tsfn = NULL;
    InterlockedExchange(&s_state, 0);
    s_ready = CreateEventW(NULL, TRUE, FALSE, NULL);
    s_thread = CreateThread(NULL, 0, ShellThread, NULL, 0, NULL);
    if (s_thread) WaitForSingleObject(s_ready, 3000);
    CloseHandle(s_ready);
    s_ready = NULL;
  }
  p_napi_create_int32(env, (int32_t)InterlockedCompareExchange(&s_state, 0, 0), &result);
  return result;
}

static napi_value ShellStop(napi_env env, napi_callback_info info) {
  (void)info;
  if (s_thread) {
    if (s_hwnd) PostMessageW(s_hwnd, WM_CLOSE, 0, 0);
    WaitForSingleObject(s_thread, 2000);
    CloseHandle(s_thread);
    s_thread = NULL;
  }
  if (s_tsfn) {
    p_napi_release_threadsafe_function(s_tsfn, napi_tsfn_abort);
    s_tsfn = NULL;
  }
  napi_value undef;
  p_napi_get_undefined(env, &undef);
  return undef;
}

// shellMenu(spec): the menu shown on the next right-click.
static napi_value ShellMenu(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], undef;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  ShellLockInit();
  char* spec = argc >= 1 ? ArgString(env, argv[0]) : NULL;
  wchar_t* w = spec ? Utf8ToWide(spec) : NULL;
  if (spec) HeapFree(GetProcessHeap(), 0, spec);
  EnterCriticalSection(&s_lock);
  if (s_menu) HeapFree(GetProcessHeap(), 0, s_menu);
  s_menu = w;
  LeaveCriticalSection(&s_lock);
  p_napi_get_undefined(env, &undef);
  return undef;
}

// shellHotkeys("id,mods,vk;..."): replaces every registered hotkey.
static napi_value ShellHotkeys(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], undef;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  ShellLockInit();
  char* spec = argc >= 1 ? ArgString(env, argv[0]) : NULL;
  EnterCriticalSection(&s_lock);
  lstrcpynA(s_hotkeys, spec ? spec : "", sizeof(s_hotkeys));
  LeaveCriticalSection(&s_lock);
  if (spec) HeapFree(GetProcessHeap(), 0, spec);
  if (s_hwnd) PostMessageW(s_hwnd, SHELL_APPLY_HOTKEYS, 0, 0);
  p_napi_get_undefined(env, &undef);
  return undef;
}

// shellTip(text): tray tooltip.
static napi_value ShellTip(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], undef;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  ShellLockInit();
  char* t = argc >= 1 ? ArgString(env, argv[0]) : NULL;
  wchar_t* w = t ? Utf8ToWide(t) : NULL;
  EnterCriticalSection(&s_lock);
  lstrcpynW(s_tip, w ? w : L"", 128);
  LeaveCriticalSection(&s_lock);
  if (t) HeapFree(GetProcessHeap(), 0, t);
  if (w) HeapFree(GetProcessHeap(), 0, w);
  if (s_hwnd) PostMessageW(s_hwnd, SHELL_SET_TIP, 0, 0);
  p_napi_get_undefined(env, &undef);
  return undef;
}

// shellCommand(id): as if the menu item was picked (diagnostics only).
static napi_value ShellCommand(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], undef;
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  char* t = argc >= 1 ? ArgString(env, argv[0]) : NULL;
  if (t && s_hwnd) PostMessageW(s_hwnd, WM_COMMAND, (WPARAM)atoi(t), 0);
  if (t) HeapFree(GetProcessHeap(), 0, t);
  p_napi_get_undefined(env, &undef);
  return undef;
}

static void Export(napi_env env, napi_value exports, const char* name, napi_callback cb) {
  napi_value fn;
  p_napi_create_function(env, name, NAPI_AUTO_LENGTH, cb, NULL, &fn);
  p_napi_set_named_property(env, exports, name, fn);
}

__declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  if (!ResolveNapi()) return exports;  // host without N-API exports: module is empty, JS falls back
  Export(env, exports, "start", Start);
  Export(env, exports, "stop", Stop);
  Export(env, exports, "getDelta", GetDelta);
  Export(env, exports, "foregroundProcess", ForegroundProcess);
  Export(env, exports, "drain", Drain);
  Export(env, exports, "stats", Stats);
  Export(env, exports, "setMotion", SetMotion);
  Export(env, exports, "keyState", KeyState);
  Export(env, exports, "keyChar", KeyChar);
  Export(env, exports, "shellStart", ShellStart);
  Export(env, exports, "shellStop", ShellStop);
  Export(env, exports, "shellMenu", ShellMenu);
  Export(env, exports, "shellHotkeys", ShellHotkeys);
  Export(env, exports, "shellTip", ShellTip);
  Export(env, exports, "shellCommand", ShellCommand);
  return exports;
}

__declspec(dllexport) int32_t node_api_module_get_api_version_v1(void) { return 8; }

BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID r) { (void)h; (void)reason; (void)r; return TRUE; }
