# Segura a área de transferência do Windows, para provocar no OpenMic o erro
# "O texto não entrou nem foi copiado":
#   powershell -ExecutionPolicy Bypass -File docs\roteiro\segurar-area-de-transferencia.ps1
# Não lê nem muda o que está copiado. Enquanto corre, nenhum app copia nem cola.
# Ctrl+C solta antes do tempo.
param([int]$Segundos = 60)

Add-Type -Namespace OpenMic -Name Area -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
public static extern IntPtr CreateWindowExW(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
[DllImport("user32.dll")] public static extern bool DestroyWindow(IntPtr window);
[DllImport("user32.dll", SetLastError = true)] public static extern bool OpenClipboard(IntPtr owner);
[DllImport("user32.dll")] public static extern bool CloseClipboard();
'@

# Uma janela invisível, só de mensagens (HWND_MESSAGE): sem janela, o Windows
# deixaria outro app abrir a área de transferência ao mesmo tempo.
$janela = [OpenMic.Area]::CreateWindowExW(0, 'STATIC', $null, 0, 0, 0, 0, 0, [IntPtr](-3), [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero)
if ($janela -eq [IntPtr]::Zero) { Write-Host 'Falhou: não foi possível criar a janela.'; exit 1 }
$aberta = $false
try {
    for ($i = 0; $i -lt 100 -and -not $aberta; $i++) {
        $aberta = [OpenMic.Area]::OpenClipboard($janela)
        if (-not $aberta) { [Threading.Thread]::Sleep(20) }
    }
    if (-not $aberta) { Write-Host 'Falhou: outro app está usando a área de transferência. Tente de novo.'; exit 1 }
    Write-Host "PRESA por $Segundos segundos. Faça o Ditado agora."
    $fim = [DateTime]::UtcNow.AddSeconds($Segundos)
    while (($falta = ($fim - [DateTime]::UtcNow).TotalSeconds) -gt 0) {
        Write-Host ("`r  faltam {0,3:0} s " -f $falta) -NoNewline
        [Threading.Thread]::Sleep(250)
    }
} finally {
    if ($aberta) { [void][OpenMic.Area]::CloseClipboard() }
    [void][OpenMic.Area]::DestroyWindow($janela)
    if ($aberta) { Write-Host "`nSOLTA. Copiar e colar voltaram ao normal." }
}
