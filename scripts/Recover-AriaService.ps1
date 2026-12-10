$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_Service -Filter "Name='RtBot'" |
    Select-Object Name, State, ProcessId, PathName | ConvertTo-Json
Get-CimInstance Win32_Process -Filter "Name='RtBot.exe'" |
    Select-Object ProcessId, ExecutablePath | ConvertTo-Json
if ((Get-Service RtBot).Status -eq 'Stopped') {
    Start-Service RtBot
    Write-Output 'Restarted the stopped RtBot service without changing its files.'
}
