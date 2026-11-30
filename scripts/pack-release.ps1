$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$releaseDir = Join-Path $repoRoot "release"

if (Test-Path $releaseDir) {
  Remove-Item $releaseDir -Recurse -Force
}
New-Item -ItemType Directory -Path $releaseDir | Out-Null

Write-Host "==> 1. Building JS/TS packages and UI targets..."
Push-Location $repoRoot
try {
  npm run build:all
  if ($LASTEXITCODE -ne 0) { throw "npm run build:all failed" }
} finally {
  Pop-Location
}

Write-Host "==> 2. Packaging Antigravity 2.0 MCP App plugin zip..."
$pluginStage = Join-Path $releaseDir "_stage_plugin"
New-Item -ItemType Directory -Path "$pluginStage\dist", "$pluginStage\assets" -Force | Out-Null
Copy-Item "$repoRoot\packages\mcp-server\plugin-template\plugin.json" "$pluginStage\plugin.json"
Copy-Item "$repoRoot\packages\mcp-server\plugin-template\mcp_config.json" "$pluginStage\mcp_config.json"
Copy-Item "$repoRoot\packages\mcp-server\plugin-template\assets\logo.svg" "$pluginStage\assets\logo.svg"
Copy-Item "$repoRoot\packages\mcp-server\dist\server.mjs" "$pluginStage\dist\server.mjs"
Copy-Item "$repoRoot\packages\mcp-server\dist\app.html" "$pluginStage\dist\app.html"
Compress-Archive -Path "$pluginStage\*" -DestinationPath "$releaseDir\agy-usage-monitor-plugin.zip" -CompressionLevel Optimal

Write-Host "==> 3. Publishing Windows Tray App (framework-dependent)..."
$trayProj = Join-Path $repoRoot "apps\tray-win\AgentUsageTray.csproj"
$fdStage = Join-Path $releaseDir "_stage_tray_fd"
dotnet publish $trayProj -c Release -r win-x64 --self-contained false -o $fdStage
if ($LASTEXITCODE -ne 0) { throw "dotnet publish (framework-dependent) failed" }
Get-ChildItem $fdStage -Filter "*.pdb" | Remove-Item -Force
Compress-Archive -Path "$fdStage\*" -DestinationPath "$releaseDir\AgentUsageTray-win-x64-framework-dependent.zip" -CompressionLevel Optimal

Write-Host "==> 4. Publishing Windows Tray App (self-contained)..."
$scStage = Join-Path $releaseDir "_stage_tray_sc"
dotnet publish $trayProj -c Release -r win-x64 --self-contained true -o $scStage
if ($LASTEXITCODE -ne 0) { throw "dotnet publish (self-contained) failed" }
Get-ChildItem $scStage -Filter "*.pdb" | Remove-Item -Force
Compress-Archive -Path "$scStage\*" -DestinationPath "$releaseDir\AgentUsageTray-win-x64-self-contained.zip" -CompressionLevel Optimal

# Clean staging folders
Remove-Item $pluginStage, $fdStage, $scStage -Recurse -Force

Write-Host "`n==> Release artifacts ready:"
Get-ChildItem $releaseDir -File | Select-Object Name, @{Name="SizeMB";Expression={[math]::Round($_.Length / 1MB, 2)}} | Format-Table -AutoSize
