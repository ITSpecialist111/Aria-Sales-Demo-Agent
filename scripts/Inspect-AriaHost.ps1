$ErrorActionPreference = 'Stop'
$configs = foreach ($file in Get-ChildItem 'C:\rtbot\app' -Filter 'appsettings*.json') {
    $r = (Get-Content $file.FullName -Raw | ConvertFrom-Json).RtBot
    [pscustomobject]@{
        file = $file.Name
        fqdn = $r.Media.ServiceFqdn
        endpoint = $r.Voice.Endpoint
        model = $r.Voice.Model
        scribeModel = $r.Facilitator.ScribeModel
        workIq = $r.Tools.EnableWorkIq
        additionalServers = @($r.Tools.AdditionalServers | ForEach-Object {
            [pscustomobject]@{ name = $_.Name; url = $_.Url; delegated = $_.RequiresDelegatedAuth; scope = $_.Scope }
        })
    }
}
[pscustomobject]@{
    service = (Get-Service RtBot).Status.ToString()
    configs = @($configs)
    dotnet = @(& 'C:\Program Files\dotnet\dotnet.exe' --list-sdks)
    edge = Test-Path 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
    sourcePresent = Test-Path 'C:\rtbot\src\RtBot\RtBot.csproj'
    buildTask = @(Get-ScheduledTask -TaskName RtBotBuild | Select-Object -ExpandProperty Actions | Select-Object Execute, Arguments)
} | ConvertTo-Json -Depth 7
