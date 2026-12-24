#requires -Version 7.5
# 只使用仓库内的合成数据与临时测试目录。缺少已锁定的依赖时直接报错。
[CmdletBinding()]
param(
    [switch] $Release,
    [switch] $Junction,
    [ValidateRange(1, 128)]
    [int] $Jobs = 4
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Path $PSScriptRoot -Parent
Push-Location -LiteralPath $root
try {
    & (Join-Path $root 'docs/contracts/check.ps1')
    $options = @('--frozen', '--quiet', '--jobs', "$Jobs")
    if ($Release) {
        $options += '--release'
    }
    cargo test --workspace @options
    if ($Junction -and $IsWindows) {
        cargo test --package godyssey-core --test redirected_directory @options -- --ignored
    }
    cargo build --package godyssey-core --example manual_backup @options
    cargo test --package godyssey-core --example manual_backup @options -- --include-ignored
    cargo doc --workspace --no-deps @options
    $json = (cargo run --package godyssey-core --example synthetic @options) -join "`n"
    $schema = Join-Path $root 'docs/contracts/library_snapshot.v2.schema.json'
    if (-not (Test-Json -Json $json -SchemaFile $schema)) {
        throw 'Rust 示例输出与主工程 v2 Schema 不一致'
    }
    $result = ConvertFrom-Json -InputObject $json -DateKind String
    if ($result.mode -ne 'synthetic' -or $result.schemaVersion -ne 2) {
        throw 'Rust 示例必须输出 v2 合成数据'
    }
    Write-Output '离线复核通过。覆盖 Rust 核心、手填备份工具、Tauri 模拟调用、共享契约与合成示例。'
}
finally {
    Pop-Location
}
