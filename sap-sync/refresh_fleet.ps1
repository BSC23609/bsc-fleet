<#
  refresh_fleet.ps1 - SAP Business One -> Fleet Tracker (fleet.bharatsteels.in)
  Same model as refresh_crm.ps1: runs on the SAP server every 15 minutes (Task Scheduler), reads the SAP company
  database READ-ONLY and sends the results to the Fleet Tracker over HTTPS. No inbound port, no files left behind.

  What it sends each run (last 13 months, so late postings and corrections are picked up):
    trips   - A/R invoices delivered by one of our vehicles (vehicle no. on the invoice / transporter = our vehicle) with
              the amount the trip earned:  freight billed to the customer  >  Transporter Rate (PMT x MT, LPS = lump sum)
              >  @BSC_SALE_TRANSPORT route rate x MT.   A/R credit notes reverse billed freight.
            - GRPOs where our vehicle collected the material (purchase pickups), valued at the purchase route rate x MT.
    vehexp  - every posting to each vehicle's SAP expense GL account (set on the vehicle in the app), with the narration
              of the A/P invoice / payment / journal behind it. The app sorts each one into driver beta, tyres, repairs,
              FC / insurance / tax, or "Unclassified (check)".

  Run by hand first (PowerShell, NOT cmd):
      powershell -ExecutionPolicy Bypass -File C:\scripts\refresh_fleet.ps1
  Then schedule it - see INSTALL.md.

  Config: the same C:\scripts\config.ini as refresh_crm.ps1, plus two lines:
      fleet_url=https://fleet.bharatsteels.in
      fleet_push_secret=<same value as SAP_PUSH_SECRET in the Fleet Tracker's Vercel settings>
#>
param([int]$Months = 13)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Cfg       = "C:\scripts\config.ini"
$LogFile   = "C:\scripts\refresh_fleet.log"
$BatchSize = 400

function Log($m){ "$([DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss'))  $m" | Tee-Object -FilePath $LogFile -Append }
if((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 2MB){ $t=Get-Content $LogFile -Tail 5000; Set-Content $LogFile $t }

# ---- config.ini ----
$ini=@{}; Get-Content $Cfg | ForEach-Object {
  if($_ -match '^\s*([^=;#\[]+)=(.*)$'){ $ini[$matches[1].Trim().ToLower()]=$matches[2].Trim() }
}
$dbUser = if($ini.crm_db_user){$ini.crm_db_user}elseif($ini.username){$ini.username}else{$ini.user}
$dbPass = if($ini.crm_db_user){$ini.crm_db_password}else{$ini.password}
$AppUrl = if($ini.fleet_url){$ini.fleet_url.TrimEnd('/')}else{'https://fleet.bharatsteels.in'}
$Secret = $ini.fleet_push_secret
if(-not $ini.server -or -not $dbUser){ Log "ERROR: config.ini missing server/username - check $Cfg"; exit 1 }
if(-not $Secret -or $Secret.Length -lt 16){ Log "ERROR: fleet_push_secret missing in $Cfg (16+ characters, same as SAP_PUSH_SECRET on Vercel)"; exit 1 }
$db = if($ini.database){$ini.database}else{'BSC_FINAL_2707'}
$csb = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
$csb['Data Source']=$ini.server; $csb['Initial Catalog']=$db; $csb['User ID']=$dbUser; $csb['Password']=$dbPass
$csb['TrustServerCertificate']=$true; $csb['Connect Timeout']=30; $csb['ApplicationIntent']='ReadOnly'
$connStr = $csb.ConnectionString

function Invoke-Sql($sql){
  $conn=New-Object System.Data.SqlClient.SqlConnection $connStr
  $conn.Open()
  try{
    $cmd=$conn.CreateCommand(); $cmd.CommandText=$sql; $cmd.CommandTimeout=300
    $da=New-Object System.Data.SqlClient.SqlDataAdapter $cmd
    $dt=New-Object System.Data.DataTable; [void]$da.Fill($dt)
  } finally { $conn.Close() }
  return ,$dt
}
function V($r, $c){ if($r.Table.Columns.Contains($c)){ $v=$r[$c]; if($v -is [DBNull]){ return $null }; return $v } return $null }
function Num($x){ if($null -eq $x -or "$x" -eq ''){ return 0.0 }; return [double]$x }
function Norm([string]$s){ if(-not $s){ return '' }; return ($s.ToUpper() -replace '[^A-Z0-9]', '') }
function D($x){ if($x -is [DateTime]){ return $x.ToString('yyyy-MM-dd') }; if($x){ return ([string]$x).Substring(0,10) }; return $null }

$Run = [DateTime]::Now.ToString('yyyyMMddHHmmss') + '-' + (Get-Random -Maximum 99999)
function Send-App($method, $body){
  $tries=0
  while($true){
    try {
      if($method -eq 'GET'){ return Invoke-RestMethod -Uri "$AppUrl/api/sap-push" -Method Get -Headers @{ Authorization = "Bearer $Secret" } -TimeoutSec 60 -UseBasicParsing }
      $json  = $body | ConvertTo-Json -Depth 6 -Compress
      $bytes = [Text.Encoding]::UTF8.GetBytes($json)
      return Invoke-RestMethod -Uri "$AppUrl/api/sap-push" -Method Post -Body $bytes -ContentType 'application/json; charset=utf-8' `
                               -Headers @{ Authorization = "Bearer $Secret" } -TimeoutSec 120 -UseBasicParsing
    } catch {
      $tries++
      if($tries -ge 3){ throw "Fleet Tracker upload failed ($($body.section)): $($_.Exception.Message)" }
      Start-Sleep -Seconds (5 * $tries)
    }
  }
}
function Send-Rows($section, $rows, $window){
  $arr=@($rows); $n=$arr.Count
  for($i=0; $i -lt $n; $i+=$BatchSize){
    $j=[Math]::Min($i+$BatchSize, $n)-1
    $null=Send-App 'POST' @{ run=$Run; section=$section; window=$window; rows=@($arr[$i..$j]) }
  }
  return $n
}

# ---- single instance ----
$LockPath="$env:TEMP\refresh_fleet.lock"
if(Test-Path $LockPath){
  $age=(Get-Date)-(Get-Item $LockPath).LastWriteTime
  if($age.TotalMinutes -lt 30){ Log "Another instance is running. Exiting."; exit 0 }
  Remove-Item $LockPath -Force
}
New-Item $LockPath -ItemType File -Force | Out-Null

try {
  $from = (Get-Date -Day 1).AddMonths(-($Months - 1)).ToString('yyyy-MM-dd')
  $to   = (Get-Date).ToString('yyyy-MM-dd')
  $window = @{ from=$from; to=$to }
  $f = $from.Replace('-',''); $t = $to.Replace('-','')
  Log "Fleet refresh run $Run ($from to $to)"

  # ---- what to look for: vehicles + their SAP expense accounts, from the app ----
  $cfgApp = Send-App 'GET' $null
  $Vehicles = @($cfgApp.vehicles)
  if($Vehicles.Count -eq 0){ throw "The app returned no active vehicles." }
  # match on the last 6 characters (AF6394) - also catches "AF 6394", "TN 04 AF 6394"; "6394 Van" style uses the last 4
  $Keys = @{}; foreach($v in $Vehicles){ $k=Norm $v.reg_no; if($k.Length -ge 6){ $Keys[$k.Substring($k.Length-6)] = $v.reg_no } }
  Log "  vehicles: $(($Vehicles | ForEach-Object { $_.reg_no }) -join ', ')"

  # transporter business partners named after our vehicles (e.g. BSV01329 'TN18CA0415 Van')
  $BpVeh=@{}
  $bps = Invoke-Sql "SELECT CardCode, CardName FROM OCRD WHERE CardType = 'S'"
  foreach($b in $bps.Rows){ $n=Norm $b.CardName; foreach($k in $Keys.Keys){ if($n.Contains($k)){ $BpVeh[[string]$b.CardCode]=$Keys[$k] } } }

  function Find-Vehicle($r){
    foreach($c in @('U_Vechno','U_VehicleNo','U_VSPVCH','U_VSPVEH1','U_VSPVEH2','U_VSPVEH3','U_VSPVEH4','U_VSPVEH5','U_VSPTRNA','U_VSPTRPNM')){
      $n = Norm ([string](V $r $c))
      if($n){ foreach($k in $Keys.Keys){ if($n.Contains($k)){ return $Keys[$k] } } }
    }
    $tc=[string](V $r 'U_TrnspCode'); if($tc -and $BpVeh.ContainsKey($tc)){ return $BpVeh[$tc] }
    $tn = Norm ([string](V $r 'U_VSPTRNA'))
    foreach($k in $Keys.Keys){ if($tn -match ('^' + $k.Substring(2) + '(VAN|TRAILOR|TRAILER|LORRY|TRUCK)?$')){ return $Keys[$k] } }
    return $null
  }

  # ---- route rate master ----
  $Rates=@{}
  try {
    $rm = Invoke-Sql "SELECT U_From, U_To, U_SALES_30MT, U_PURCHASE_30MT FROM [@BSC_SALE_TRANSPORT]"
    foreach($r in $rm.Rows){ $Rates[(Norm $r.U_From) + '>' + (Norm $r.U_To)] = $r }
  } catch { Log "  (rate master @BSC_SALE_TRANSPORT not readable: $($_.Exception.Message))" }
  function Route-Rate($fromP, $toP, $field){
    $key=(Norm $fromP)+'>'+(Norm $toP)
    if($Rates.ContainsKey($key)){ return @((Num $Rates[$key][$field]), 'Route rate') }
    $tn=Norm $toP
    if($tn){ foreach($k in $Rates.Keys){ if($k.StartsWith('BHARAT>') -and $k.Substring(7).Contains($tn)){ return @((Num $Rates[$k][$field]), 'Nearest route rate') } } }
    return @(0.0, $null)
  }

  # ---- columns present on the document tables (UDFs differ between databases) ----
  $cols=@{}
  foreach($r in (Invoke-Sql "SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME IN ('OINV','ORIN','OPDN')").Rows){ $cols["$($r.TABLE_NAME).$($r.COLUMN_NAME)".ToUpper()]=1 }
  function HCols($tbl){
    $want=@('U_Vechno','U_VehicleNo','U_VSPVCH','U_VSPVEH1','U_VSPVEH2','U_VSPVEH3','U_VSPVEH4','U_VSPVEH5','U_VSPTRNA','U_VSPTRPNM','U_TrnspCode','U_Dname','U_From','U_To','U_TCType','U_TransporterRate')
    return (($want | ForEach-Object { if($cols.ContainsKey("$tbl.$_".ToUpper())){ "H.[$_]" } else { "NULL AS [$_]" } }) -join ', ')
  }
  $qty = "SUM(CASE WHEN UPPER(ISNULL(L.unitMsr,'')) IN ('KG','KGS') THEN L.Quantity/1000.0 ELSE L.Quantity END)"

  # ======================= trips =======================
  $trips = New-Object System.Collections.Generic.List[object]
  # A/R invoices
  $inv = Invoke-Sql @"
SELECT H.DocEntry, H.DocNum, H.DocDate, H.CardName, ISNULL(H.TotalExpns,0) AS Freight, $(HCols 'OINV'),
  (SELECT $qty FROM INV1 L WHERE L.DocEntry = H.DocEntry) AS MT
FROM OINV H WHERE H.CANCELED = 'N' AND H.DocDate BETWEEN '$f' AND '$t'
"@
  foreach($r in $inv.Rows){
    $veh = Find-Vehicle $r; if(-not $veh){ continue }
    $mt=[math]::Round((Num $r.MT),3); $freight=Num $r.Freight; $rate=Num (V $r 'U_TransporterRate'); $type=([string](V $r 'U_TCType')).Trim().ToUpper()
    if($freight -gt 0){ $amt=$freight; $basis='Freight billed to customer' }
    elseif($rate -gt 0){ if($type -eq 'LPS'){ $amt=$rate; $basis="LPS transporter rate $rate" } else { $amt=$rate*$mt; $basis="Transporter rate $rate x $mt MT" } }
    else {
      $rr = Route-Rate (V $r 'U_From') (V $r 'U_To') 'U_SALES_30MT'
      if($rr[0] -gt 0){ $amt=$rr[0]*$mt; $basis="$($rr[1]) $($rr[0]) x $mt MT" } else { $amt=0; $basis='No rate - route not in the rate master' }
    }
    $trips.Add([ordered]@{ Key="INV$($r.DocEntry)"; DocDate=(D $r.DocDate); RegNo=$veh; Purpose='Customer delivery'; Customer=[string]$r.CardName; DocNum=[string]$r.DocNum;
      RouteFrom=[string](V $r 'U_From'); RouteTo=[string](V $r 'U_To'); MT=$mt; Amount=[math]::Round($amt,2); Basis=$basis; Driver=[string](V $r 'U_Dname') })
  }
  # A/R credit notes: billed freight given back
  $cn = Invoke-Sql @"
SELECT H.DocEntry, H.DocNum, H.DocDate, H.CardName, ISNULL(H.TotalExpns,0) AS Freight, $(HCols 'ORIN')
FROM ORIN H WHERE H.CANCELED = 'N' AND ISNULL(H.TotalExpns,0) <> 0 AND H.DocDate BETWEEN '$f' AND '$t'
"@
  foreach($r in $cn.Rows){
    $veh = Find-Vehicle $r; if(-not $veh){ continue }
    $trips.Add([ordered]@{ Key="RIN$($r.DocEntry)"; DocDate=(D $r.DocDate); RegNo=$veh; Purpose='Customer delivery'; Customer=[string]$r.CardName; DocNum="CN $($r.DocNum)";
      RouteFrom=[string](V $r 'U_From'); RouteTo=[string](V $r 'U_To'); MT=0; Amount=-[math]::Round((Num $r.Freight),2); Basis='Credit note - freight given back'; Driver=[string](V $r 'U_Dname') })
  }
  $nInv = $trips.Count
  # GRPO: our vehicle collected the material
  $pickFail = $false
  try {
    $gr = Invoke-Sql @"
SELECT H.DocEntry, H.DocNum, H.DocDate, H.CardName, $(HCols 'OPDN'),
  (SELECT $qty FROM PDN1 L WHERE L.DocEntry = H.DocEntry) AS MT
FROM OPDN H WHERE H.CANCELED = 'N' AND H.DocDate BETWEEN '$f' AND '$t'
"@
    foreach($r in $gr.Rows){
      $veh = Find-Vehicle $r; if(-not $veh){ continue }
      $mt=[math]::Round((Num $r.MT),3); $rate=Num (V $r 'U_TransporterRate'); $type=([string](V $r 'U_TCType')).Trim().ToUpper()
      if($rate -gt 0){ if($type -eq 'LPS'){ $amt=$rate; $basis="LPS transporter rate $rate" } else { $amt=$rate*$mt; $basis="Transporter rate $rate x $mt MT" } }
      else {
        $toP = V $r 'U_From'; if(-not $toP){ $toP = V $r 'U_To' }
        $rr = Route-Rate 'BHARAT' $toP 'U_PURCHASE_30MT'
        if($rr[0] -gt 0){ $amt=$rr[0]*$mt; $basis="$($rr[1]) (purchase) $($rr[0]) x $mt MT" } else { $amt=0; $basis='No rate - pickup place not in the rate master' }
      }
      $trips.Add([ordered]@{ Key="GRPO$($r.DocEntry)"; DocDate=(D $r.DocDate); RegNo=$veh; Purpose='Purchase pickup'; Customer=[string]$r.CardName; DocNum="GRPO $($r.DocNum)";
        RouteFrom=[string](V $r 'U_From'); RouteTo=$(if(V $r 'U_To'){[string](V $r 'U_To')}else{'BHARAT'}); MT=$mt; Amount=[math]::Round($amt,2); Basis=$basis; Driver=[string](V $r 'U_Dname') })
    }
  } catch { $pickFail = $true; Log "  (purchase pickups not sent: $($_.Exception.Message))" }

  # ======================= vehicle expense postings =======================
  $accts = @($Vehicles | Where-Object { $_.sap_exp_acct } | ForEach-Object { "'" + ($_.sap_exp_acct -replace "'", "") + "'" })
  $AcctVeh=@{}; foreach($v in $Vehicles){ if($v.sap_exp_acct){ $AcctVeh[[string]$v.sap_exp_acct]=$v.reg_no } }
  $exp = New-Object System.Collections.Generic.List[object]
  if($accts.Count -gt 0){
    $je = Invoke-Sql @"
SELECT CAST(L.TransId AS varchar(20)) + '-' + CAST(L.Line_ID AS varchar(10)) AS [Key], H.RefDate, L.Account, (L.Debit - L.Credit) AS Amount,
  H.TransType, H.BaseRef,
  COALESCE(NULLIF(LTRIM(P.Comments),''), NULLIF(LTRIM(R.Comments),''), NULLIF(LTRIM(L.LineMemo),''), H.Memo) AS Txt,
  COALESCE(P.CardName, R.CardName, V.CardName) AS Vendor
FROM JDT1 L
JOIN OJDT H ON H.TransId = L.TransId
LEFT JOIN OPCH P ON H.TransType = '18' AND P.DocEntry = H.CreatedBy
LEFT JOIN ORPC R ON H.TransType = '19' AND R.DocEntry = H.CreatedBy
LEFT JOIN OVPM V ON H.TransType = '46' AND V.DocEntry = H.CreatedBy
WHERE L.Account IN ($($accts -join ',')) AND H.RefDate BETWEEN '$f' AND '$t'
"@
    foreach($r in $je.Rows){
      $exp.Add([ordered]@{ Key=[string]$r.Key; RefDate=(D $r.RefDate); RegNo=$AcctVeh[[string]$r.Account]; Account=[string]$r.Account; Amount=[math]::Round((Num $r.Amount),2);
        Text=[string]$r.Txt; Vendor=[string]$r.Vendor; TransType=[string]$r.TransType; DocNum=[string]$r.BaseRef })
    }
  } else { Log "  (no vehicle has a SAP expense account set - vehexp skipped)" }

  # ======================= send =======================
  $counts=[ordered]@{}
  $counts.trips  = Send-Rows 'trips'  $trips $window;  Log "  trips $($counts.trips) (sales $nInv, pickups $($counts.trips - $nInv))"
  $counts.vehexp = Send-Rows 'vehexp' $exp   $window;  Log "  vehicle postings $($counts.vehexp)"
  # if the pickup query failed, don't let the app remove trips it didn't get this time
  $secs = if($pickFail){ @('vehexp') } else { @('trips','vehexp') }
  $r = Send-App 'POST' @{ run=$Run; section='done'; window=$window; sections=$secs; counts=$counts }
  Log "Done. Removed (no longer in SAP): $($r.removed)"
}
catch {
  Log "ERROR: $($_.Exception.Message)"
  try { $null = Send-App 'POST' @{ run=$Run; section='error'; message=$_.Exception.Message } } catch { }
  exit 1
}
finally {
  if(Test-Path $LockPath){ Remove-Item $LockPath -Force -ErrorAction SilentlyContinue }
}
