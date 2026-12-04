# Streams thermal-zone temperatures as pipe-separated lines for the
# dsh-sysline host plugin. ASCII only on purpose: Windows PowerShell
# reads BOM-less scripts in the ANSI code page.
#
#   T|<zone>|<kelvin x 10>|<percent passive limit>
#   E|<error message>
#
# The class lives in root/cimv2 and is readable without administrator rights;
# MSAcpi_ThermalZoneTemperature is not, which is why it is not used here.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

while ($true) {
  try {
    $zones = @(Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop)
    if ($zones.Count -eq 0) {
      [Console]::Out.WriteLine('E|no thermal zone reported by Win32_PerfFormattedData_Counters_ThermalZoneInformation')
    }
    foreach ($zone in $zones) {
      $tenths = $zone.HighPrecisionTemperature
      if ($null -eq $tenths) { continue }
      $passive = 0
      if ($null -ne $zone.PercentPassiveLimit) { $passive = [int]$zone.PercentPassiveLimit }
      [Console]::Out.WriteLine(('T|{0}|{1}|{2}' -f $zone.Name, [int]$tenths, $passive))
    }
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine(('E|{0}' -f $_.Exception.Message))
    [Console]::Out.Flush()
  }
  Start-Sleep -Seconds 5
}
