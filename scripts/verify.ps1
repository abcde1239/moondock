# Run from any directory with PowerShell 7, MoonBit and Node on PATH.
[CmdletBinding()]
param(
    [ValidateSet('All', 'Core', 'Playground')]
    [string] $Suite = 'All',
    [switch] $AllMoonTargets,
    [switch] $Browser,
    [switch] $Bench
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runCore = $Suite -ne 'Playground'
$runPlayground = $Suite -ne 'Core'
if (($Browser -and -not $runPlayground) -or ($Bench -and -not $runCore)) {
    throw 'Use -Browser with All or Playground, and -Bench with All or Core.'
}

$results = [ordered]@{}
function Invoke-Step([string] $Name, [bool] $Enabled, [scriptblock] $Work, [string] $SkipReason = 'not selected') {
    if (-not $Enabled) {
        $results[$Name] = "NOT RUN ($SkipReason)"
        return
    }
    Write-Host "`n== $Name =="
    try {
        & $Work
        $results[$Name] = 'PASS'
    } catch {
        $results[$Name] = 'FAIL'
        Write-Host $_.Exception.Message
    }
}

function Invoke-Native([string] $Program, [string[]] $Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program $($Arguments -join ' ') exited with $LASTEXITCODE" }
}

# Work on a temporary copy of the MoonBit module. moon info generates files in
# the source tree; this keeps both generated interfaces and build results out
# of the caller's checkout, including a partially staged migration.
$buildRoot = Join-Path $repo '_build'
if (!(Test-Path -LiteralPath $buildRoot)) { New-Item -ItemType Directory -Path $buildRoot | Out-Null }
$buildItem = Get-Item -LiteralPath $buildRoot
if (!$buildItem.PSIsContainer -or ($buildItem.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Refusing to use a linked or non-directory _build path.'
}
$temp = (Resolve-Path -LiteralPath $buildRoot).Path
$module = Join-Path $temp ('moondock-verify-' + [guid]::NewGuid().ToString('N'))
$artifact = Join-Path $module '_build/js/release/build/bridge/bridge.js'

function Invoke-Moon([string[]] $Arguments) {
    Invoke-Native moon (@('-C', $module) + $Arguments)
}

function Read-Interfaces([string] $Source) {
    $files = [ordered]@{}
    Get-ChildItem -LiteralPath $Source -Filter '*.mbti' -File -Recurse | Sort-Object FullName | ForEach-Object {
        $key = [IO.Path]::GetRelativePath($Source, $_.FullName)
        $files[$key] = [IO.File]::ReadAllText($_.FullName).Replace("`r`n", "`n")
    }
    return $files
}

$originalEngine = $env:MOONDOCK_ENGINE
Push-Location $repo
try {
    New-Item -ItemType Directory -Path $module | Out-Null
    Copy-Item -LiteralPath @('moon.mod', 'README.md', 'src') -Destination $module -Recurse

    Invoke-Step 'Generated MoonBit interfaces' $runCore {
        $source = Join-Path $module 'src'
        $expected = Read-Interfaces $source
        if (!$expected.Count) { throw 'No baseline .mbti files under src/.' }
        # Remove only the copied interfaces so obsolete package interfaces are detected too.
        Get-ChildItem -LiteralPath $source -Filter '*.mbti' -File -Recurse | ForEach-Object {
            Remove-Item -LiteralPath $_.FullName
        }
        Invoke-Moon @('info')
        $actual = Read-Interfaces $source
        $changed = @(@($expected.Keys) + @($actual.Keys) | Sort-Object -Unique | Where-Object {
            !$expected.Contains($_) -or !$actual.Contains($_) -or $expected[$_] -cne $actual[$_]
        })
        if ($changed.Count) { throw "Generated interfaces differ: $($changed -join ', ')" }
    }
    Invoke-Step 'MoonBit formatting' $runCore { Invoke-Moon @('fmt', '--check') }
    Invoke-Step 'MoonBit strict check' $runCore { Invoke-Moon @('check', '--deny-warn') }

    $targets = if ($AllMoonTargets) { @('all') } else { @('wasm', 'js') }
    foreach ($target in $targets) {
        Invoke-Step "MoonBit tests ($target debug)" $runCore { Invoke-Moon @('test', '--target', $target) }
        Invoke-Step "MoonBit tests ($target release)" $runCore { Invoke-Moon @('test', '--target', $target, '--release') }
    }
    foreach ($command in @('main', 'workspace')) {
        Invoke-Step "CLI ($command)" $runCore { Invoke-Moon @('run', "src/cmd/$command") }
    }
    Invoke-Step 'External MoonBit consumer' $runCore {
        # Test the same relative workspace layout as the quickstart, without copying build caches.
        $consumer = Join-Path $module 'examples/moonbit'
        New-Item -ItemType Directory -Path $consumer -Force | Out-Null
        Copy-Item -LiteralPath @('examples/moonbit/moon.mod', 'examples/moonbit/moon.work', 'examples/moonbit/main') -Destination $consumer -Recurse
        Invoke-Native moon @('-C', $consumer, 'check', '--deny-warn', 'main')
        Invoke-Native moon @('-C', $consumer, 'test', 'main')
    }
    Invoke-Step 'Workspace benchmark build' $runCore { Invoke-Moon @('bench', '--build-only', '--release', 'src/bench') }
    Invoke-Step 'Workspace benchmark execution' ($runCore -and $Bench) {
        Invoke-Moon @('bench', '--release', 'src/bench')
    } 'use -Bench with All or Core'

    Invoke-Step 'JS release bridge build' $runPlayground {
        Invoke-Moon @('build', '--target', 'js', '--release', 'src/bridge')
        if (!(Test-Path -LiteralPath $artifact -PathType Leaf)) { throw "Missing JS bridge artifact: $artifact" }
    }
    Invoke-Step 'Node unit tests' $runPlayground {
        $tests = @(Get-ChildItem -LiteralPath 'tests' -File -Filter '*.test.mjs' | Sort-Object Name | ForEach-Object FullName)
        if (!$tests.Count) { throw 'No Node tests found under tests/.' }
        $env:MOONDOCK_ENGINE = $artifact
        Invoke-Native node (@('--test') + $tests)
    }
    $runBrowser = $runPlayground -and $Browser -and $results['JS release bridge build'] -eq 'PASS'
    $reason = if ($Browser) { 'a successful fresh bridge build is required' } else { 'use -Browser with All or Playground' }
    Invoke-Step 'Browser smoke' $runBrowser {
        $env:MOONDOCK_ENGINE = $artifact
        Invoke-Native node @('--test', 'tests/browser/smoke.mjs')
    } $reason
} finally {
    $env:MOONDOCK_ENGINE = $originalEngine
    Pop-Location
    if (Test-Path -LiteralPath $module) {
        $resolved = (Resolve-Path -LiteralPath $module).Path
        $buildLink = (Get-Item -LiteralPath $temp).Attributes -band [IO.FileAttributes]::ReparsePoint
        $moduleLink = (Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint
        if (!$buildLink -and !$moduleLink -and $resolved -ceq $module -and (Split-Path -Parent $resolved) -ceq $temp) {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        } else {
            Write-Warning 'Temporary module path changed; not deleting it.'
        }
    }
}

Write-Host "`n== Verification summary =="
foreach ($entry in $results.GetEnumerator()) { Write-Host "$($entry.Value): $($entry.Key)" }
if ($results.Values -contains 'FAIL') { exit 1 }
