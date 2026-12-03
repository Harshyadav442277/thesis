#Requires -Version 7.0
# The owner's first live cycle. Agents never run this with a key.
# It never prints the key: the .env file is only tested for a non-empty value.

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$envFile = Join-Path $PSScriptRoot '.env'
$cli = Join-Path $PSScriptRoot 'bin' 'thesis.mjs'
$thesis = Join-Path $PSScriptRoot 'theses' 'aapl.example.json'

function Stop-Script([string]$Message, [int]$Code = 3) {
    Write-Host $Message
    exit $Code
}

if (-not (Test-Path -LiteralPath $envFile)) {
    $example = Join-Path $PSScriptRoot '.env.example'
    Stop-Script "No .env file. Create it, paste your key, then run this script again:`n  Copy-Item '$example' '$envFile'`n  notepad '$envFile'"
}

git -C $PSScriptRoot check-ignore -q .env
if ($LASTEXITCODE -ne 0) { Stop-Script 'Refusing: apps/thesis/.env is not ignored by git (or is already tracked).' }

$hasKey = Select-String -LiteralPath $envFile -Quiet -Pattern '^\s*TELEGRAPH_API_KEY\s*=\s*["'']?[^\s"'']'
if (-not $hasKey -and -not $env:TELEGRAPH_API_KEY) {
    Start-Process notepad.exe -ArgumentList "`"$envFile`""
    Stop-Script 'TELEGRAPH_API_KEY is empty. Paste the key after TELEGRAPH_API_KEY= in Notepad, save, close, then run this script again.'
}

Write-Host "`n== check (free)"
node $cli check $thesis
if ($LASTEXITCODE -ne 0) { Stop-Script "check failed with exit code $LASTEXITCODE. Nothing was bought." $LASTEXITCODE }

Write-Host "`n== probe (paid: three direct asks)"
node $cli probe --live
if ($LASTEXITCODE -ne 0) {
    Stop-Script "STOP: the probe failed with exit code $LASTEXITCODE. Do not run a live cycle. Read the probe file named above (the probe may already have spent money)." $LASTEXITCODE
}

Write-Host @'

The reply parser was written from the documentation, not from a paid reply. The probe file named above
shows the real shape; if you have not had it checked, a live run can spend and still answer UNKNOWN.
Also check that the thresholds in theses\aapl.example.json are levels you actually hold.
'@
$answer = Read-Host 'Type YES to run one live cycle (spends escrow, capped at 0.60 USD)'
if ($answer -cne 'YES') { Stop-Script 'Not confirmed. No live cycle was run.' 0 }

Write-Host "`n== run --live"
node $cli run $thesis --live
$runExit = $LASTEXITCODE
if ($runExit -ne 0) { Write-Host "run exited with code $runExit. Showing what was recorded." }

Write-Host "`n== receipts"
$receipts = node $cli receipts $thesis --live
$receipts | ForEach-Object { Write-Host $_ }

$hashes = [regex]::Matches(($receipts -join "`n"), '0x[0-9a-fA-F]{64}').Value | Sort-Object -Unique
$unverified = 0
foreach ($hash in $hashes) {
    Write-Host "`n== verify $hash"
    node $cli verify $hash
    if ($LASTEXITCODE -ne 0) { $unverified++ }
}
if (-not $hashes) { Write-Host 'No signal hash was recorded: there is nothing to verify.' }

Write-Host "`n== evidence"
node $cli evidence $thesis
$evidenceExit = $LASTEXITCODE

Write-Host "`nDone. run exit $runExit, signals not verified $unverified, evidence exit $evidenceExit."
Write-Host 'Read apps\thesis\evidence before committing it.'
exit $runExit
