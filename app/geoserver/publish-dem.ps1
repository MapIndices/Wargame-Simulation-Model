param(
  [string]$GeoServerUrl = $(if ($env:GEOSERVER_URL) { $env:GEOSERVER_URL } else { "http://localhost:8080/geoserver" }),
  [string]$GeoServerUser = $(if ($env:GEOSERVER_USER) { $env:GEOSERVER_USER } else { "admin" }),
  [string]$GeoServerPass = $(if ($env:GEOSERVER_PASS) { $env:GEOSERVER_PASS } else { "geoserver" }),
  [string]$Workspace = $(if ($env:WORKSPACE) { $env:WORKSPACE } else { "ranger" }),
  [string]$StoreName = $(if ($env:STORE_NAME) { $env:STORE_NAME } else { "yosemite_dem" }),
  [string]$LayerName = $(if ($env:LAYER_NAME) { $env:LAYER_NAME } else { "yosemite_dem" }),
  [string]$TiffFile = $(if ($env:TIFF_FILE) { $env:TIFF_FILE } else { Join-Path $PSScriptRoot "data\yosemite_dem.tif" })
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $TiffFile -PathType Leaf)) {
  Write-Error "GeoTIFF file not found at: $TiffFile`nPlace your Yosemite DEM GeoTIFF at app\geoserver\data\yosemite_dem.tif or pass -TiffFile C:\path\to\dem.tif"
  exit 1
}

$pair = "$($GeoServerUser):$($GeoServerPass)"
$encodedCreds = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($pair))
$authHeaders = @{ Authorization = "Basic $encodedCreds" }

Write-Host "Checking GeoServer at $GeoServerUrl..."
try {
  Invoke-WebRequest -Uri "$GeoServerUrl/rest/about/version.json" -Headers $authHeaders -UseBasicParsing | Out-Null
} catch {
  Write-Error "GeoServer is not reachable at $GeoServerUrl. Start GeoServer first (docker compose up -d or a native install on port 8080)."
  exit 1
}

Write-Host "Creating workspace '$Workspace' (if missing)..."
$wsBody = "<workspace><name>$Workspace</name></workspace>"
try {
  Invoke-WebRequest -Uri "$GeoServerUrl/rest/workspaces" `
    -Method Post `
    -Headers $authHeaders `
    -ContentType "text/xml" `
    -Body $wsBody `
    -UseBasicParsing | Out-Null
} catch {
  $statusCode = $null
  if ($_.Exception.Response) {
    $statusCode = [int]$_.Exception.Response.StatusCode
  }
  if ($statusCode -ne 409) {
    Write-Error "Failed to create or verify workspace '$Workspace' (HTTP $statusCode)."
    exit 1
  }
}

Write-Host "Uploading and publishing DEM '$($Workspace):$($LayerName)' from $TiffFile..."
$uploadUrl = "$GeoServerUrl/rest/workspaces/$Workspace/coveragestores/$StoreName/file.geotiff?configure=first&coverageName=$LayerName"
try {
  $resp = Invoke-WebRequest -Uri $uploadUrl `
    -Method Put `
    -Headers $authHeaders `
    -ContentType "image/tiff" `
    -InFile $TiffFile `
    -UseBasicParsing
  if ($resp.StatusCode -ne 200 -and $resp.StatusCode -ne 201) {
    Write-Error "Publishing failed with HTTP $($resp.StatusCode)."
    exit 1
  }
} catch {
  Write-Error "Publishing failed: $_"
  exit 1
}

Write-Host "Published successfully: $($Workspace):$($LayerName)"
Write-Host "WMS GetCapabilities: $GeoServerUrl/wms?service=WMS&request=GetCapabilities"
Write-Host "WCS GetCapabilities: $GeoServerUrl/wcs?service=WCS&version=2.0.1&request=GetCapabilities"
