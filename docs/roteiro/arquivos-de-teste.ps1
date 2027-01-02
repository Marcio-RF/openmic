# Creates, in the Desktop, the folder "openmic-teste" with the invented files of the
# full manual script:
#   powershell -ExecutionPolicy Bypass -File docs\roteiro\arquivos-de-teste.ps1
#
# - texto-medio.txt, with about 5 thousand characters
# - texto-longo.txt, with more than 16 thousand, which ends in FIM
# - dicionario-grande.json, with 1,000 Termos
param([string]$Folder = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'openmic-teste'))

$Folder = (New-Item -ItemType Directory -Force $Folder).FullName
function Save-Text([string]$Name, [string]$Text) {
    [IO.File]::WriteAllText((Join-Path $Folder $Name), $Text, (New-Object Text.UTF8Encoding $false))
}

function New-LongText([int]$Lines) {
    (1..$Lines | ForEach-Object {
        "Linha $_. A feira da praça abre cedo, e o moinho antigo fica do outro lado do rio, perto da ponte nova."
    }) -join "`n"
}
Save-Text 'texto-medio.txt' (New-LongText 48)
Save-Text 'texto-longo.txt' ((New-LongText 160) + "`nFIM")

$terms = 1..1000 | ForEach-Object {
    @{ spelling = "Vortana$_"; heardForms = @("vortena$_"); origin = 'manual' }
}
Save-Text 'dicionario-grande.json' (@{ format = 'openmic-dictionary'; version = 1; terms = $terms } | ConvertTo-Json -Depth 4)

Write-Host "Criados em $Folder"
