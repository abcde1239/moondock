$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path

moon -C $project build --target js --release src/bridge
if ($LASTEXITCODE -ne 0) { throw "MoonBit bridge build failed ($LASTEXITCODE)" }
$artifact = Join-Path $project '_build/js/release/build/bridge/bridge.js'
Copy-Item -LiteralPath $artifact -Destination (Join-Path $PSScriptRoot 'engine.js')
