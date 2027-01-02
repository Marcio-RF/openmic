# Holds the clipboard of Windows, to cause in OpenMic the error "O texto não entrou
# nem foi copiado":
#   powershell -ExecutionPolicy Bypass -File docs\roteiro\segurar-area-de-transferencia.ps1
# It neither reads nor changes what is copied. While it runs, no app copies or
# pastes. Ctrl+C lets go before the time.
param([int]$Seconds = 60)

Add-Type -Namespace OpenMic -Name Clipboard -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
public static extern IntPtr CreateWindowExW(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
[DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr window);
[DllImport("user32.dll", SetLastError = true)] public static extern bool OpenClipboard(IntPtr owner);
[DllImport("user32.dll")] public static extern bool CloseClipboard();
'@

# An invisible window, only for messages (HWND_MESSAGE): without a window, Windows
# would let another app open the clipboard at the same time.
$window = [OpenMic.Clipboard]::CreateWindowExW(0, 'STATIC', $null, 0, 0, 0, 0, 0, [IntPtr](-3), [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero)
if ($window -eq [IntPtr]::Zero) { Write-Host 'Falhou: não foi possível criar a janela.'; exit 1 }
$isOpen = $false
try {
    for ($i = 0; $i -lt 100 -and -not $isOpen; $i++) {
        $isOpen = [OpenMic.Clipboard]::OpenClipboard($window)
        if (-not $isOpen) { [Threading.Thread]::Sleep(20) }
    }
    if (-not $isOpen) { Write-Host 'Falhou: outro app está usando a área de transferência. Tente de novo.'; exit 1 }
    Write-Host "PRESA por $Seconds segundos. Faça o Ditado agora."
    $end = [DateTime]::UtcNow.AddSeconds($Seconds)
    while (($left = ($end - [DateTime]::UtcNow).TotalSeconds) -gt 0) {
        Write-Host ("`r  faltam {0,3:0} s " -f $left) -NoNewline
        [Threading.Thread]::Sleep(250)
    }
} finally {
    if ($isOpen) { [void][OpenMic.Clipboard]::CloseClipboard() }
    [void][OpenMic.Clipboard]::DestroyWindow($window)
    if ($isOpen) { Write-Host "`nSOLTA. Copiar e colar voltaram ao normal." }
}
