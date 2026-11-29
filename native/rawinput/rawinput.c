// rawinput.c - GlassKeys raw mouse motion + foreground process lookup.
//
// Adapted from KeyCast's native/rawinput/rawinput.c (GPL-3.0-or-later,
// https://github.com/yzRobo/KeyCast). Changes for GlassKeys, 2026-11:
//   * N-API is resolved at runtime from the host executable, so the module
//     cross-compiles with mingw and needs no import library (no MSVC needed).
//   * Wake-on-motion: instead of JS polling on a timer, the raw input thread
//     notifies JS once when motion arrives after a read. Idle = zero wakeups.
//   * foregroundProcess(): name of the focused window's executable, for
//     per-game profile switching.
//
// PRIVACY: only relative motion counts are read (absolute packets are
// ignored), summed into two integers, and reset on every read. Buttons, wheel
// and keyboard data are never read here. Nothing is buffered or stored.

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdbool.h>
#include <stdint.h>
#include <js_native_api_types.h>
#include <node_api_types.h>

// ---- Runtime-resolved N-API --------------------------------------------------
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
  X(napi_status, napi_unref_threadsafe_function, (napi_env, napi_threadsafe_function))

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

// ---- Raw input thread ----------------------------------------------------------
static HANDLE g_thread = NULL;
static DWORD g_threadId = 0;
static HWND g_hwnd = NULL;
static HANDLE g_ready = NULL;
static volatile LONG g_ok = 0;
static volatile LONG g_dx = 0;
static volatile LONG g_dy = 0;
static volatile LONG g_armed = 1;          // 1 = notify JS on the next motion packet
static napi_threadsafe_function g_tsfn = NULL;

static const wchar_t CLASS_NAME[] = L"GlassKeysRawInput";

static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
  switch (msg) {
    case WM_INPUT: {
      BYTE buffer[sizeof(RAWINPUT) + 64];
      UINT size = sizeof(buffer);
      if (GetRawInputData((HRAWINPUT)lParam, RID_INPUT, buffer, &size, sizeof(RAWINPUTHEADER)) != (UINT)-1) {
        RAWINPUT* raw = (RAWINPUT*)buffer;
        if (raw->header.dwType == RIM_TYPEMOUSE && !(raw->data.mouse.usFlags & MOUSE_MOVE_ABSOLUTE)) {
          LONG x = raw->data.mouse.lLastX, y = raw->data.mouse.lLastY;
          if (x || y) {
            InterlockedExchangeAdd(&g_dx, x);
            InterlockedExchangeAdd(&g_dy, y);
            // Wake JS once per read cycle; it re-arms by calling getDelta().
            if (g_tsfn && InterlockedExchange(&g_armed, 0) == 1) {
              p_napi_call_threadsafe_function(g_tsfn, NULL, napi_tsfn_nonblocking);
            }
          }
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
  // Message-only window: invisible, never focused, exists only as the sink.
  HWND hwnd = CreateWindowExW(0, CLASS_NAME, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, inst, NULL);
  if (!hwnd) {
    SetEvent(g_ready);
    return 0;
  }
  RAWINPUTDEVICE rid;
  rid.usUsagePage = 0x01;  // generic desktop
  rid.usUsage = 0x02;      // mouse
  rid.dwFlags = RIDEV_INPUTSINK;
  rid.hwndTarget = hwnd;
  if (!RegisterRawInputDevices(&rid, 1, sizeof(rid))) {
    DestroyWindow(hwnd);
    SetEvent(g_ready);
    return 0;
  }
  g_hwnd = hwnd;
  InterlockedExchange(&g_ok, 1);
  SetEvent(g_ready);

  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  rid.dwFlags = RIDEV_REMOVE;
  rid.hwndTarget = NULL;
  RegisterRawInputDevices(&rid, 1, sizeof(rid));
  g_hwnd = NULL;
  return 0;
}

static void ReleaseTsfn(void) {
  if (g_tsfn) {
    p_napi_release_threadsafe_function(g_tsfn, napi_tsfn_abort);
    g_tsfn = NULL;
  }
}

// start(onMotion?) -> boolean. onMotion() is called (no arguments) when motion
// arrives after the last getDelta(); call getDelta() to read and re-arm.
static napi_value Start(napi_env env, napi_callback_info info) {
  napi_value result;
  if (g_thread != NULL) {
    p_napi_get_boolean(env, true, &result);
    return result;
  }
  size_t argc = 1;
  napi_value argv[1];
  p_napi_get_cb_info(env, info, &argc, argv, NULL, NULL);
  if (argc >= 1) {
    napi_valuetype t;
    p_napi_typeof(env, argv[0], &t);
    if (t == napi_function) {
      napi_value name;
      p_napi_create_string_utf8(env, "glasskeys-rawinput", NAPI_AUTO_LENGTH, &name);
      if (p_napi_create_threadsafe_function(env, argv[0], NULL, name, 0, 1, NULL, NULL, NULL, NULL, &g_tsfn) == napi_ok) {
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
  return exports;
}

__declspec(dllexport) int32_t node_api_module_get_api_version_v1(void) { return 8; }

BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID r) { (void)h; (void)reason; (void)r; return TRUE; }
