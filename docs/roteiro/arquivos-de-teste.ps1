# Cria na Área de Trabalho a pasta "openmic-teste", com os arquivos inventados do
# roteiro completo:
#   powershell -ExecutionPolicy Bypass -File docs\roteiro\arquivos-de-teste.ps1
#
# - texto-medio.txt, com cerca de 5 mil caracteres
# - texto-longo.txt, com mais de 16 mil, que termina em FIM
# - dicionario-grande.json, com 1.000 Termos
param([string]$Pasta = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'openmic-teste'))

$Pasta = (New-Item -ItemType Directory -Force $Pasta).FullName
function Save-Text([string]$Nome, [string]$Texto) {
    [IO.File]::WriteAllText((Join-Path $Pasta $Nome), $Texto, (New-Object Text.UTF8Encoding $false))
}

function New-LongText([int]$Linhas) {
    (1..$Linhas | ForEach-Object {
        "Linha $_. A feira da praça abre cedo, e o moinho antigo fica do outro lado do rio, perto da ponte nova."
    }) -join "`n"
}
Save-Text 'texto-medio.txt' (New-LongText 48)
Save-Text 'texto-longo.txt' ((New-LongText 160) + "`nFIM")

$termos = 1..1000 | ForEach-Object {
    @{ spelling = "Vortana$_"; heardForms = @("vortena$_"); origin = 'manual' }
}
Save-Text 'dicionario-grande.json' (@{ format = 'openmic-dictionary'; version = 1; terms = $termos } | ConvertTo-Json -Depth 4)

Write-Host "Criados em $Pasta"
