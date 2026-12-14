' Тихий автозапуск СтройCRM при входе в Windows (лежит в папке Startup)
Dim shell, repo
Set shell = CreateObject("Wscript.Shell")
repo = "C:\Users\User\Documents\Strata\Workspace\stroy-crm"
shell.Run "powershell -NoProfile -ExecutionPolicy Bypass -File """ & repo & "\deploy\start-prod.ps1""", 0, False