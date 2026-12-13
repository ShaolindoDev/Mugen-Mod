#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#include <stdlib.h>
#include <string.h>

// Layout: "Mugen Mod.exe" (this launcher) + "data" (loose files) +
// "locales" and "resources" folders at the root. The real app runs from
// data\app.exe, so link data\resources and data\locales to the root
// folders with junctions (no admin needed) before starting it.
static void makeJunction(const wchar_t *link, const wchar_t *target) {
    if (GetFileAttributesW(link) != INVALID_FILE_ATTRIBUTES) return;
    if (!CreateDirectoryW(link, NULL)) return;
    wchar_t substitute[MAX_PATH + 8];
    _snwprintf(substitute, MAX_PATH + 8, L"\\??\\%s", target);
    size_t subLen = wcslen(substitute) * sizeof(wchar_t);
    size_t printLen = wcslen(target) * sizeof(wchar_t);
    DWORD bufSize = (DWORD)(16 + subLen + printLen + 2 * sizeof(wchar_t));
    BYTE *buf = (BYTE *)calloc(1, bufSize);
    if (!buf) return;
    DWORD *tag = (DWORD *)buf;
    WORD *len = (WORD *)(buf + 4);
    WORD *so = (WORD *)(buf + 8), *sl = (WORD *)(buf + 10);
    WORD *po = (WORD *)(buf + 12), *pl = (WORD *)(buf + 14);
    wchar_t *path = (wchar_t *)(buf + 16);
    *tag = 0xA0000003; // IO_REPARSE_TAG_MOUNT_POINT
    *len = (WORD)(8 + subLen + printLen + 2 * sizeof(wchar_t));
    *so = 0; *sl = (WORD)subLen;
    *po = (WORD)(subLen + sizeof(wchar_t)); *pl = (WORD)printLen;
    memcpy(path, substitute, subLen);
    memcpy((BYTE *)path + subLen + sizeof(wchar_t), target, printLen);
    HANDLE h = CreateFileW(link, GENERIC_WRITE, 0, NULL, OPEN_EXISTING,
                           FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, NULL);
    if (h != INVALID_HANDLE_VALUE) {
        DWORD returned = 0;
        DeviceIoControl(h, 0x000900A4 /* FSCTL_SET_REPARSE_POINT */, buf,
                        8 + *len, NULL, 0, &returned, NULL);
        CloseHandle(h);
    }
    free(buf);
}

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE hPrev, LPWSTR cmdLine, int showCmd) {
    (void)hInstance; (void)hPrev; (void)showCmd;
    wchar_t exePath[MAX_PATH];
    if (!GetModuleFileNameW(NULL, exePath, MAX_PATH)) return 1;
    wchar_t *slash = wcsrchr(exePath, L'\\');
    if (!slash) return 1;
    *slash = L'\0';

    wchar_t appPath[MAX_PATH], workDir[MAX_PATH], link[MAX_PATH], target[MAX_PATH];
    _snwprintf(workDir, MAX_PATH, L"%s\\data", exePath);
    _snwprintf(appPath, MAX_PATH, L"%s\\data\\app.exe", exePath);
    _snwprintf(link, MAX_PATH, L"%s\\data\\resources", exePath);
    _snwprintf(target, MAX_PATH, L"%s\\resources", exePath);
    makeJunction(link, target);
    _snwprintf(link, MAX_PATH, L"%s\\data\\locales", exePath);
    _snwprintf(target, MAX_PATH, L"%s\\locales", exePath);
    makeJunction(link, target);

    wchar_t command[32768];
    if (cmdLine && cmdLine[0])
        _snwprintf(command, 32768, L"\"%s\" %s", appPath, cmdLine);
    else
        _snwprintf(command, 32768, L"\"%s\"", appPath);

    STARTUPINFOW si = { sizeof(si) };
    PROCESS_INFORMATION pi = {0};
    if (!CreateProcessW(appPath, command, NULL, NULL, FALSE, 0, NULL, workDir, &si, &pi)) {
        MessageBoxW(NULL, L"Não consegui abrir o Mugen Mod. Confira se as pastas \"data\", \"locales\" e \"resources\" estão junto do executável.",
                    L"Mugen Mod", MB_OK | MB_ICONERROR);
        return 1;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}
