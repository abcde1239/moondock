$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path

moon -C $project build --target js --release src/bridge
if ($LASTEXITCODE -ne 0) { throw "MoonBit bridge build failed ($LASTEXITCODE)" }
$artifact = Join-Path $project '_build/js/release/build/bridge/bridge.js'
Copy-Item -LiteralPath $artifact -Destination (Join-Path $PSScriptRoot 'engine.js')
# Stage only SDK and example assets under the existing local server root.
foreach ($folder in 'packages/web', 'examples') {
    $source = Join-Path $project $folder
    $target = Join-Path $PSScriptRoot ('dist/' + (Split-Path -Leaf $folder))
    Get-ChildItem -LiteralPath $source -File -Recurse | Where-Object { $_.Extension -in '.js', '.css', '.html' -or $_.Name -like '*.d.ts' } | ForEach-Object {
        $dest = Join-Path $target ([IO.Path]::GetRelativePath($source, $_.FullName))
        New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
        Copy-Item -LiteralPath $_.FullName -Destination $dest
    }
}
