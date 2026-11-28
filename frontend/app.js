let API_BASE = (window.RESQ_API_BASE || localStorage.getItem("resq_api_url") || "").replace(/\/$/, "");
const $ = id => document.getElementById(id);
const fmt = n => `${Math.round(n)} min`;
let map, pickupMarker, hospitalMarker, routeLayers=[], junctionLayer=null, hospitalLayer=null;
let trafficLayer=null, incidentLayer=null, liveHospitalLayer=null, currentReport=null, eventItems=[];
let liveConfigured=false, incidentTimer=null, liveRequestBusy=false;

const BENGALURU_REGIONS = ["North Bengaluru","South Bengaluru","East Bengaluru","West Bengaluru","Central Bengaluru"];
function bengaluruRegion(lat,lon){
  // Practical five-zone grouping for the dashboard, not official BBMP boundaries.
  if(lat>=13.0) return "North Bengaluru";
  if(lat<=12.94) return "South Bengaluru";
  if(lon>=77.65) return "East Bengaluru";
  if(lon<=77.55) return "West Bengaluru";
  return "Central Bengaluru";
}
function regionGroup(label,lat,lon){
  if(Number.isFinite(lat)&&Number.isFinite(lon)) return bengaluruRegion(lat,lon);
  const value=String(label||"").toLowerCase();
  if(value.includes("north")) return "North Bengaluru";
  if(value.includes("south")) return "South Bengaluru";
  if(value.includes("east")) return "East Bengaluru";
  if(value.includes("west")) return "West Bengaluru";
  return "Central Bengaluru";
}
function groupedOptions(items,kind){
  const groups=Object.fromEntries(BENGALURU_REGIONS.map(region=>[region,[]]));
  items.forEach((item,i)=>{
    const region=bengaluruRegion(item[1],item[2]);
    groups[region].push(`<option value="${i}">${item[0]}</option>`);
  });
  return Object.entries(groups).filter(([,opts])=>opts.length).map(([name,opts])=>`<optgroup label="${name} · ${opts.length}">${opts.join("")}</optgroup>`).join("");
}
function populate(){
  $("pickup").innerHTML = groupedOptions(LOCATIONS,"location");
  $("hospital").innerHTML = groupedOptions(HOSPITALS,"hospital");
  $("pickup").value = String(Math.max(0, LOCATIONS.findIndex(x=>x[0].includes("Silk Board"))));
  $("hospital").value = String(Math.max(0, HOSPITALS.findIndex(x=>x[0].includes("St. John's"))));
}
function applyRegionFilters(){
  const hospitalRegion=$("hospitalRegionFilter").value;
  const junctionRegion=$("junctionRegionFilter").value;
  if(hospitalLayer){hospitalLayer.clearLayers();HOSPITALS.forEach(h=>{if(hospitalRegion!=="all"&&bengaluruRegion(h[1],h[2])!==hospitalRegion)return;const marker=L.circleMarker([h[1],h[2]],{radius:5,color:"#dbe6ff",weight:1,fillColor:"#80a7ff",fillOpacity:.95});marker.bindPopup(`<b>${escapeHtml(h[0])}</b><br><span>${escapeHtml(bengaluruRegion(h[1],h[2]))}</span><br>${escapeHtml(h[4])}<br><small>Indicative specialties: ${h[3].map(escapeHtml).join(", ")}</small><br><small>Reference pin · not a live capacity record</small>`);marker.addTo(hospitalLayer);});}
  if(junctionLayer){junctionLayer.clearLayers();JUNCTIONS.forEach(j=>{const region=bengaluruRegion(j[1],j[2]);if(junctionRegion!=="all"&&region!==junctionRegion)return;const marker=L.marker([j[1],j[2]],{icon:L.divIcon({className:"",html:'<div class="junction-marker"></div>',iconSize:[15,15],iconAnchor:[7,7]})});marker.bindPopup(`<b>${escapeHtml(j[0])}</b><br><span>${escapeHtml(region)}</span><br><small>${escapeHtml(j[4])}</small><br><small>Approximate named reference pin · verify before operational use</small>`);marker.bindTooltip(j[0],{permanent:false,direction:"top",className:"junction-label"});marker.addTo(junctionLayer);});}
}
function initMap(){
  map = L.map("map",{zoomControl:true,minZoom:2,preferCanvas:true}).setView([12.9716,77.5946],12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
  addJunctionLayer(); addHospitalLayer();
  $("hospitalRegionFilter").addEventListener("change",applyRegionFilters);
  $("junctionRegionFilter").addEventListener("change",applyRegionFilters);
  applyRegionFilters();
  trafficLayer=L.tileLayer(`${API_BASE}/api/traffic/flow/{z}/{x}/{y}.png`,{tileSize:256,opacity:.72,maxZoom:19,attribution:'Traffic &copy; <a href="https://www.tomtom.com/">TomTom</a>'});
  incidentLayer=L.layerGroup(); liveHospitalLayer=L.layerGroup();
  $("showJunctions").addEventListener("change",e=>toggleLayer(junctionLayer,e.target.checked));
  $("showHospitals").addEventListener("change",e=>{toggleLayer(hospitalLayer,e.target.checked);toggleLayer(liveHospitalLayer,e.target.checked);if(e.target.checked)loadMappedHospitals()});
  $("showTraffic").addEventListener("change",e=>{if(e.target.checked)enableTraffic();else map.removeLayer(trafficLayer)});
  $("showIncidents").addEventListener("change",e=>{if(e.target.checked)refreshIncidents();else map.removeLayer(incidentLayer)});
  $("fitCity").addEventListener("click",fitBengaluru);
  $("fitWorld").addEventListener("click",()=>{map.setView([20,0],2);$("mapState").textContent="GLOBAL · OPENSTREETMAP";$("mapFeedLabel").textContent="GLOBAL BASEMAP · TRAFFIC COVERAGE VARIES"});
  $("searchGlobalPlace").addEventListener("click",searchWorldwidePlace);
  $("globalPlaceSearch").addEventListener("keydown",e=>{if(e.key==="Enter")searchWorldwidePlace()});
  $("locateMe").addEventListener("click",locateUser);
  $("refreshLive").addEventListener("click",()=>{refreshLiveStatus();refreshIncidents();loadMappedHospitals();toast("Refreshing available live feeds")});
  map.on("moveend",()=>{if($("showIncidents").checked)refreshIncidents();if($("showHospitals").checked)loadMappedHospitals()});
  refreshLiveStatus();
  setTimeout(()=>{if($("showTraffic").checked)enableTraffic();refreshIncidents();loadMappedHospitals()},900);
  incidentTimer=setInterval(()=>{refreshLiveStatus();refreshIncidents()},120000);
}
function toggleLayer(layer,on){if(!layer)return;if(on)layer.addTo(map);else map.removeLayer(layer)}
function fitBengaluru(){map.setView([12.9716,77.5946],12);$("mapState").textContent="BENGALURU · INDIA";$("mapFeedLabel").textContent="BENGALURU RESPONSE NETWORK";}
async function refreshLiveStatus(){
  try{
    const r=await fetch(`${API_BASE}/api/live/status`);if(!r.ok)throw new Error();const d=await r.json();liveConfigured=!!d.tomtom_configured;
    const pill=$("liveStatus");pill.classList.toggle("online",liveConfigured);pill.classList.toggle("offline",!liveConfigured);
    pill.querySelector("span").textContent=liveConfigured?"LIVE FEEDS CONNECTED":"LIVE KEY REQUIRED";
    $("networkState").textContent=liveConfigured?"LIVE DATA CONNECTED":"MAP ONLINE · TRAFFIC KEY NEEDED";
    $("mapFeedLabel").textContent=liveConfigured?"TOMTOM LIVE TRAFFIC · BENGALURU":"BASEMAP ONLINE · CONNECT TRAFFIC API";
    $("routeSource").textContent=liveConfigured?"LIVE ROUTING":"SET API KEY";
    if(liveConfigured&&$("showTraffic").checked)enableTraffic();
  }catch{
    liveConfigured=false;$("liveStatus").classList.add("offline");$("liveStatus").querySelector("span").textContent="API OFFLINE";
    $("networkState").textContent="BACKEND NOT CONNECTED";$("mapFeedLabel").textContent="MAP ONLINE · BACKEND OFFLINE";
    $("routeSource").textContent="API OFFLINE";
  }
}
function enableTraffic(){
  if(!liveConfigured){toast("Live traffic needs a TomTom API key configured on the backend");$("showTraffic").checked=false;return;}
  if(!map.hasLayer(trafficLayer))trafficLayer.addTo(map);
}
async function refreshIncidents(){
  if(!map||!$("showIncidents").checked||map.getZoom()<9||!liveConfigured)return;
  if(liveRequestBusy)return;liveRequestBusy=true;
  try{
    const b=map.getBounds(),p=new URLSearchParams({min_lon:b.getWest(),min_lat:b.getSouth(),max_lon:b.getEast(),max_lat:b.getNorth()});
    const r=await fetch(`${API_BASE}/api/traffic/incidents?${p}`);if(!r.ok)throw new Error();const data=await r.json();
    incidentLayer.clearLayers();
    (data.incidents||[]).forEach(item=>{
      const geom=item.geometry,props=item.properties||{};if(!geom)return;
      const desc=(props.events||[]).map(e=>e.description).filter(Boolean).join(" · ")||incidentName(props.iconCategory);
      const style={color:props.magnitudeOfDelay>=3?"#ff6475":"#ffc36e",weight:5,opacity:.9};
      let layer;
      if(geom.type==="LineString")layer=L.polyline(geom.coordinates.map(c=>[c[1],c[0]]),style);
      else if(geom.type==="Point")layer=L.circleMarker([geom.coordinates[1],geom.coordinates[0]],{...style,radius:7,fillColor:style.color,fillOpacity:.9});
      if(layer)layer.bindPopup(`<b>${escapeHtml(desc)}</b><br><small>${escapeHtml(props.from||"")} ${props.to?"→ "+escapeHtml(props.to):""}</small><br><small>Delay: ${Math.round((props.delay||0)/60)} min · TomTom live incident</small>`).addTo(incidentLayer);
    });
    if($("showIncidents").checked)incidentLayer.addTo(map);
    $("lastUpdated").textContent=`LIVE FEED · ${new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",second:"2-digit"})}`;
  }catch{ $("lastUpdated").textContent="INCIDENT FEED · TEMPORARILY UNAVAILABLE"; }
  finally{liveRequestBusy=false;}
}
function incidentName(code){return ({1:"Accident",2:"Fog",3:"Dangerous conditions",4:"Rain",5:"Ice",6:"Traffic jam",7:"Lane closed",8:"Road closed",9:"Roadworks",11:"Flooding",14:"Broken-down vehicle"})[code]||"Traffic incident"}
async function loadMappedHospitals(){
  if(!map||map.getZoom()<11||!$("showHospitals").checked)return;
  try{
    const b=map.getBounds(),p=new URLSearchParams({min_lon:b.getWest(),min_lat:b.getSouth(),max_lon:b.getEast(),max_lat:b.getNorth()});
    const r=await fetch(`${API_BASE}/api/osm/hospitals?${p}`);if(!r.ok)throw new Error();const data=await r.json();
    liveHospitalLayer.clearLayers();
    (data.hospitals||[]).forEach(h=>{
      const m=L.circleMarker([h.lat,h.lon],{radius:6,color:"#dceaff",weight:1,fillColor:"#78aaff",fillOpacity:1});
      m.bindPopup(`<b>${escapeHtml(h.name)}</b><br><small>${escapeHtml(h.operator||"Mapped healthcare facility")}</small><br><small>Mapped location · OpenStreetMap</small>`).addTo(liveHospitalLayer);
    });
    if($("showHospitals").checked)liveHospitalLayer.addTo(map);
  }catch{/* Static reference pins remain visible if Overpass is unavailable. */}
}
async function searchWorldwidePlace(){
  const query=$("globalPlaceSearch").value.trim();if(!query){toast("Type a city, junction, landmark or address");return;}
  const btn=$("searchGlobalPlace");btn.disabled=true;btn.textContent="...";
  try{
    const url=`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(query)}`;
    const response=await fetch(url,{headers:{"Accept":"application/json"}});if(!response.ok)throw new Error("Place search temporarily unavailable");
    const results=await response.json();if(!results.length){toast("No match found. Try a more specific location.");return;}
    const place=results[0],lat=Number(place.lat),lon=Number(place.lon);map.setView([lat,lon],Math.max(14,map.getZoom()));
    if(window.globalSearchMarker)map.removeLayer(window.globalSearchMarker);
    window.globalSearchMarker=L.marker([lat,lon]).addTo(map).bindPopup(`<b>${escapeHtml(place.name||query)}</b><br><small>${escapeHtml(place.display_name||"")}</small><br><small>OpenStreetMap place search</small>`).openPopup();
    $("mapState").textContent="SEARCH RESULT · WORLDWIDE";addEvent("MAP SEARCH",`Located ${place.display_name||query}`);
  }catch(error){toast(error.message||"Could not search this place");}
  finally{btn.disabled=false;btn.textContent="SEARCH";}
}
function locateUser(){
  if(!navigator.geolocation){toast("Location is not supported by this browser");return;}
  navigator.geolocation.getCurrentPosition(pos=>{const p=[pos.coords.latitude,pos.coords.longitude];map.setView(p,16);if(window.userMarker)map.removeLayer(window.userMarker);window.userMarker=L.circleMarker(p,{radius:8,color:"#51e1d1",fillColor:"#51e1d1",fillOpacity:1}).addTo(map).bindPopup("Your current location (browser permission)").openPopup();},()=>toast("Location permission was not granted"),{enableHighAccuracy:true,timeout:10000});
}
function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function addJunctionLayer(){junctionLayer=L.layerGroup().addTo(map);}
function addHospitalLayer(){hospitalLayer=L.layerGroup().addTo(map);}

function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),3200)}
function addEvent(type,msg){
  const time=new Date().toLocaleTimeString("en-IN",{hour12:false});eventItems.unshift({time,type,msg});
  $("eventLog").innerHTML=eventItems.slice(0,12).map(e=>`<div class="event"><time>${e.time}</time><span><b>${escapeHtml(e.type)}</b> · ${escapeHtml(e.msg)}</span></div>`).join("");
}
function clearMap(){routeLayers.forEach(l=>map.removeLayer(l));routeLayers=[];if(pickupMarker)map.removeLayer(pickupMarker);if(hospitalMarker)map.removeLayer(hospitalMarker)}
function riskClass(r){return r==="HIGH"?"risk-high":r==="MEDIUM"?"risk-medium":""}
function renderRoutes(routes,selected){
  $("routeList").innerHTML=routes.map(r=>`<div class="route-card ${r.id===selected?'best':''}"><div class="route-top"><span class="route-name">${escapeHtml(r.name)}${r.id===selected?' · RECOMMENDED':''}</span><span class="route-eta">${fmt(r.eta_minutes)}</span></div><div class="route-meta">${Number(r.distance_km).toFixed(1)} km · ${escapeHtml(r.description||"")}<br>${r.traffic_delay_minutes!=null?`Live traffic delay: ${fmt(r.traffic_delay_minutes)} · `:""}Risk: <span class="risk-chip ${riskClass(r.risk)}">${escapeHtml(r.risk)}</span> · ${escapeHtml(r.disruption_exposure||"")}</div></div>`).join("");
}
function renderHospitals(matches){$("hospitalMatch").innerHTML=matches.map((h,i)=>`<div class="match-card"><div class="row-between"><span class="match-title">${i+1}. ${escapeHtml(h.name)}</span><span class="risk-chip">${h.match_score}% match</span></div><div class="match-meta">${h.specialties.map(escapeHtml).join(" · ")}<br>${h.distance_km.toFixed(1)} km from pickup · ${escapeHtml(h.reason)}</div></div>`).join("")}
function renderJunctions(junctions){$("junctionList").innerHTML=junctions.map((j,i)=>`<div class="junction"><span class="jnum">${String(i+1).padStart(2,"0")}</span><div>${escapeHtml(j.name)}<div class="bar"><i style="width:${j.readiness_percent}%;background:${j.readiness_percent<45?'var(--red)':j.readiness_percent<75?'var(--amber)':'var(--cyan)'}"></i></div></div><span class="jstatus ${j.readiness_percent<45?'risk':j.readiness_percent<75?'warn':''}">${escapeHtml(j.status)}</span></div>`).join("")}
function renderImpact(x){
  $("impact").innerHTML=`<div class="impact-row"><span>Baseline estimate</span><strong>${fmt(x.baseline_eta_minutes)}</strong></div><div class="impact-row"><span>Recommended ETA</span><strong>${fmt(x.recommended_eta_minutes)}</strong></div><div class="impact-row"><span>Estimated time difference</span><strong>${fmt(Math.max(0,x.baseline_eta_minutes-x.recommended_eta_minutes))}</strong></div><div class="impact-row"><span>Downstream spillback</span><strong>${escapeHtml(x.spillback.status)}</strong></div><div class="impact-row"><span>Corridor readiness score</span><strong>${x.corridor_readiness_percent}%</strong></div><div class="impact-row"><span>Route data source</span><strong>${x.live_traffic?"LIVE TOMTOM":"ESTIMATE"}</strong></div>`;
}
async function dispatch(ev){
  ev.preventDefault();const pickup=LOCATIONS[Number($("pickup").value)],hospital=HOSPITALS[Number($("hospital").value)];
  const payload={pickup:{name:pickup[0],lat:pickup[1],lon:pickup[2]},hospital:{name:hospital[0],lat:hospital[1],lon:hospital[2]},category:$("category").value,priority:$("priority").value,disruption:$("disruption").value,prefer_specialist:$("preferSpecialist").checked};
  $("routeList").innerHTML='<div class="empty-state">Querying route provider and preparing corridor analysis…</div>';
  try{
    const res=await fetch(`${API_BASE}/api/dispatch`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    if(!res.ok){const e=await res.json().catch(()=>({}));throw new Error(e.detail||"Dispatch API unavailable. Check backend deployment.");}
    const result=await res.json();currentReport={...result,request:payload,generated_at:new Date().toISOString()};
    $("kpiMission").textContent="01";$("kpiMissionSub").textContent=`${payload.priority.toUpperCase()} · ${payload.category.toUpperCase()}`;
    $("kpiEta").textContent=fmt(result.recommended_eta_minutes);$("kpiEtaSub").textContent=result.live_traffic?"TomTom live-traffic ETA":"Estimated ETA · live routing not configured";
    $("kpiReady").textContent=`${result.corridor_readiness_percent}%`;
    $("kpiReadySub").textContent="Decision-support score · not live signal state";
    $("kpiRisk").textContent=result.route_risk;$("kpiRiskSub").textContent=result.live_traffic?"Traffic-aware route risk":"Estimated route risk";
    $("routeSource").textContent=result.live_traffic?"LIVE TOMTOM":"ESTIMATED";
    renderRoutes(result.routes,result.selected_route);renderHospitals(result.hospital_matches);renderJunctions(result.junctions);renderImpact(result);
    addEvent("MISSION",`${payload.priority} ${payload.category}: ${pickup[0]} → ${hospital[0]}`);
    addEvent("ROUTE ENGINE",`${result.routes.length} options · ${result.data_source}`);
    addEvent("HOSPITAL MATCH",`${result.hospital_matches[0]?.name||hospital[0]} ranked · acceptance not verified`);
    addEvent("SPILLBACK",result.spillback.message);
    addEvent("CORRIDOR",`${result.corridor_readiness_percent}% decision-support readiness score`);
    $("exportBtn").disabled=false;await drawMap(payload,result);
    if(!result.live_traffic)toast("Mission analysed, but live traffic is not connected. ETA is an estimate.");
  }catch(e){$("routeList").innerHTML=`<div class="empty-state">${escapeHtml(e.message)}</div>`;toast("Mission analysis unavailable");}
}
async function drawMap(p,result){
  clearMap();const a=[p.pickup.lat,p.pickup.lon],b=[p.hospital.lat,p.hospital.lon];
  pickupMarker=L.circleMarker(a,{radius:8,color:"#ff6475",fillColor:"#ff6475",fillOpacity:1}).addTo(map).bindPopup("Pickup: "+escapeHtml(p.pickup.name));
  hospitalMarker=L.circleMarker(b,{radius:8,color:"#80b4ff",fillColor:"#80b4ff",fillOpacity:1}).addTo(map).bindPopup("Destination: "+escapeHtml(p.hospital.name));
  let drawn=0;
  (result.routes||[]).forEach((r,i)=>{const coords=r.geometry?.coordinates;if(coords?.length>1){const layer=L.polyline(coords.map(c=>[c[1],c[0]]),{color:r.id===result.selected_route?"#51e1d1":"#8197ad",weight:r.id===result.selected_route?6:3,opacity:r.id===result.selected_route ? .98 : .48,dashArray:r.id===result.selected_route?null:"7 8"}).addTo(map);routeLayers.push(layer);drawn++;}});
  if(!drawn){const line=L.polyline([a,b],{color:"#51e1d1",weight:4,dashArray:"8 8",opacity:.8}).addTo(map);routeLayers.push(line);}
  map.fitBounds(L.featureGroup([pickupMarker,hospitalMarker,...routeLayers]).getBounds().pad(.15));
  addEvent("MAP",drawn?"Live route geometry displayed":"Route line is indicative; live route geometry unavailable");
  addEvent("JUNCTIONS",`${JUNCTIONS.length} named Bengaluru reference pins · approximate positions`);
}
function exportReport(){if(!currentReport)return;const blob=new Blob([JSON.stringify(currentReport,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="resq-route-mission-report.json";a.click();URL.revokeObjectURL(url)}
async function runInterventionComparison(){
  const payload={ambulance_eta_minutes:Number($("labEta").value),normal_traffic_delay_minutes:Number($("labDelay").value),downstream_capacity_percent:Number($("labCapacity").value),disruption:$("labDisruption").value};
  const box=$("strategyResults");box.textContent="Comparing strategies…";
  try{const res=await fetch(`${API_BASE}/api/interventions/compare`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});if(!res.ok)throw new Error("Intervention API unavailable");const data=await res.json();
    box.className="lab-results";box.innerHTML=`<div class="result-banner">${escapeHtml(data.classification)} · RECOMMENDED: ${escapeHtml(data.recommended_strategy)}</div>${data.strategies.map(x=>`<div class="strategy-result ${x.id===data.recommended_strategy?'recommended':''}"><strong>${escapeHtml(x.id)} · ${escapeHtml(x.name)} ${x.id===data.recommended_strategy?' · RECOMMENDED':''}</strong><small>Ambulance ETA ${x.eta.toFixed(1)} min · Normal traffic delay ${x.traffic.toFixed(1)} min · Risk ${x.risk.toFixed(1)}/100 · Spillback events ${x.spillback} · Recovery ${x.recovery} min · Score ${x.score} · ${x.feasible?'FEASIBLE':'REJECTED'}</small></div>`).join("")}<p class="microcopy">${escapeHtml(data.objective)} ${escapeHtml(data.safety_note)}</p>`;
    addEvent("INTERVENTION LAB",`Strategy ${data.recommended_strategy} ranked first in simulated comparison`);
  }catch(e){box.textContent=e.message;}
}
async function runFleetDemo(){
  const box=$("fleetResults");box.textContent="Checking shared junctions…";
  const payload={missions:[{mission_id:"AMB-01",priority:"critical",eta_minutes:9,junctions:["Silk Board","Iblur"]},{mission_id:"AMB-02",priority:"urgent",eta_minutes:7,junctions:["Silk Board","Agara"]}]};
  try{const res=await fetch(`${API_BASE}/api/fleet/resolve-conflicts`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});if(!res.ok)throw new Error("Fleet API unavailable");const data=await res.json();box.className="lab-results";box.innerHTML=`<div class="result-banner">${escapeHtml(data.classification)}</div><b>Priority order</b>${data.mission_order.map(m=>`<div class="impact-row"><span>${escapeHtml(m.mission_id)} · ${escapeHtml(m.priority)}</span><strong>${m.eta_minutes} min</strong></div>`).join("")}<br><b>Shared junctions</b>${data.shared_junction_conflicts.length?data.shared_junction_conflicts.map(c=>`<div class="strategy-result"><strong>${escapeHtml(c.junction)} · ${c.missions.map(escapeHtml).join(" / ")}</strong><small>${escapeHtml(c.resolution)}</small></div>`).join(""):"<p>No shared junction conflicts found.</p>"}<p class="microcopy">${escapeHtml(data.safety_note)}</p>`;addEvent("FLEET",`${data.shared_junction_conflicts.length} shared-junction conflict(s) detected`);}catch(e){box.textContent=e.message;}
}
async function runRecovery(){
  const box=$("recoveryResults");box.textContent="Estimating recovery…";
  const payload={queued_vehicles:Number($("recoveryQueue").value),affected_junctions:Number($("recoveryJunctions").value),downstream_capacity_percent:Number($("recoveryCapacity").value)};
  try{const res=await fetch(`${API_BASE}/api/recovery/evaluate`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});if(!res.ok)throw new Error("Recovery API unavailable");const data=await res.json();box.className="lab-results";box.innerHTML=`<div class="result-banner">${escapeHtml(data.classification)}</div><div class="impact-row"><span>Estimated recovery time</span><strong>${data.estimated_recovery_minutes} min</strong></div><ol>${data.recommended_sequence.map(x=>`<li>${escapeHtml(x)}</li>`).join("")}</ol><p class="microcopy">${escapeHtml(data.safety_note)}</p>`;addEvent("RECOVERY",`Illustrative recovery estimate: ${data.estimated_recovery_minutes} minutes`);}catch(e){box.textContent=e.message;}
}



async function runCommandCentre(){
  const box=$("commandResults");box.className="lab-results empty-state";box.textContent="Coordinating route, hospital and demo fleet recommendations…";
  try{
    const pickup=LOCATIONS[Number($("pickup").value)],hospital=HOSPITALS[Number($("hospital").value)];
    const payload={pickup:{name:pickup[0],lat:pickup[1],lon:pickup[2]},hospital:{name:hospital[0],lat:hospital[1],lon:hospital[2]},category:$("category").value,priority:$("priority").value,disruption:$("disruption").value,prefer_specialist:$("preferSpecialist").checked};
    const [route,fleet]=await Promise.all([
      apiPost("/api/dispatch",payload),
      apiPost("/api/fleet/allocate",{emergency_category:payload.category,priority:payload.priority,vehicles:[
        {vehicle_id:"AMB-01",available:true,distance_km:4.2,capabilities:["trauma","cardiac","general"]},
        {vehicle_id:"AMB-02",available:true,distance_km:2.8,capabilities:["paediatric","maternity","general"]},
        {vehicle_id:"AMB-03",available:true,distance_km:6.1,capabilities:["stroke","cardiac","trauma"]},
        {vehicle_id:"AMB-04",available:false,distance_km:1.2,capabilities:["general"]}
      ]})
    ]);
    const topHospital=route.hospital_matches?.[0];const vehicle=fleet.assigned_vehicle;
    const notes=$("commandNotes").value.trim();
    box.className="lab-results";
    box.innerHTML=`<div class="result-banner">COORDINATED RESPONSE PLAN · ${route.live_traffic?"LIVE TOMTOM ROUTING":"ROUTE ESTIMATE"}</div>
      <div class="command-output">
        <div class="metric-tile"><small>Recommended route ETA</small><strong>${escapeHtml(String(route.recommended_eta_minutes))} min</strong></div>
        <div class="metric-tile"><small>Demo fleet recommendation</small><strong>${vehicle?escapeHtml(vehicle.vehicle_id):"NONE"}</strong></div>
        <div class="metric-tile"><small>Corridor readiness</small><strong>${route.corridor_readiness_percent}%</strong></div>
      </div>
      <div class="command-step"><b>1 · Route intelligence</b>${escapeHtml(route.routes.find(r=>r.id===route.selected_route)?.name||"Recommended route")} selected. Risk: ${escapeHtml(route.route_risk)}. Source: ${escapeHtml(route.data_source)}.</div>
      <div class="command-step"><b>2 · Hospital matching</b>${escapeHtml(topHospital?.name||hospital[0])} ranked highest (${topHospital?.match_score??"--"}% indicative match). Live bed capacity and acceptance are not verified.</div>
      <div class="command-step"><b>3 · Fleet recommendation</b>${vehicle?`${escapeHtml(vehicle.vehicle_id)} suggested at ${vehicle.distance_km} km; capability match: ${vehicle.specialty_capability_match?"yes":"no"}.` : "No available demo vehicle supplied."} This is a simulated allocation, not a dispatch.</div>
      <div class="command-step"><b>4 · Corridor and safety</b>${route.corridor_readiness_percent}% decision-support readiness. ${escapeHtml(route.spillback.message)}</div>
      ${notes?`<p class="microcopy"><b>Operator notes:</b> ${escapeHtml(notes)}</p>`:""}
      <div class="result-banner">NEXT ACTION: Operator review and approval required before any real-world action.</div>
      <p class="microcopy">This is a coordinated rule-based prototype, not a connected LLM agent. Fleet data is illustrative; hospital capacity is unverified; no ambulance, hospital or traffic signal is contacted or controlled. For emergencies in India, call 112 or 108.</p>`;
    currentReport={...route,request:payload,orchestration:{fleet,operator_notes:notes},generated_at:new Date().toISOString()};
    renderRoutes(route.routes,route.selected_route);renderHospitals(route.hospital_matches);renderJunctions(route.junctions);renderImpact(route);
    $("kpiMission").textContent="01";$("kpiMissionSub").textContent=`${payload.priority.toUpperCase()} · ${payload.category.toUpperCase()}`;
    $("kpiEta").textContent=fmt(route.recommended_eta_minutes);$("kpiEtaSub").textContent=route.live_traffic?"TomTom live-traffic ETA":"Estimated ETA";
    $("kpiReady").textContent=`${route.corridor_readiness_percent}%`;$("kpiReadySub").textContent="Decision-support score";
    $("kpiRisk").textContent=route.route_risk;$("kpiRiskSub").textContent=route.live_traffic?"Traffic-aware risk":"Estimated route risk";
    $("exportBtn").disabled=false;
    addEvent("RESQ ORCHESTRATOR",`Coordinated ${payload.priority} ${payload.category} response plan generated`);
    addEvent("FLEET RECOMMENDATION",vehicle?`${vehicle.vehicle_id} suggested from demo fleet`:"No available demo vehicle");
    addEvent("HUMAN APPROVAL","Plan requires operator review; no real-world dispatch performed");
    await drawMap(payload,route);
  }catch(e){box.className="lab-results empty-state";box.textContent=e.message;toast("Could not coordinate response");}
}

async function apiPost(path,payload){
  if(!API_BASE) throw new Error("Render API URL is not configured. Click API URL in the top bar and paste your Render service URL.");
  const res=await fetch(`${API_BASE}${path}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
  const data=await res.json().catch(()=>({detail:"Invalid API response"}));
  if(!res.ok)throw new Error(data.detail||`API request failed (${res.status})`);
  return data;
}
async function apiGet(path){
  if(!API_BASE)throw new Error("Render API URL is not configured. Click API URL in the top bar and paste your Render service URL.");
  const res=await fetch(`${API_BASE}${path}`);const data=await res.json().catch(()=>({detail:"Invalid API response"}));
  if(!res.ok)throw new Error(data.detail||`API request failed (${res.status})`);return data;
}

async function allocateFleetDemo(){
  const box=$("fleetResults");box.textContent="Ranking available demo vehicles…";
  try{
    const d=await apiPost("/api/fleet/allocate",{emergency_category:$("category").value,priority:$("priority").value,vehicles:[
      {vehicle_id:"AMB-01",available:true,distance_km:4.2,capabilities:["trauma","cardiac","general"]},
      {vehicle_id:"AMB-02",available:true,distance_km:2.8,capabilities:["paediatric","maternity","general"]},
      {vehicle_id:"AMB-03",available:true,distance_km:6.1,capabilities:["stroke","cardiac","trauma"]},
      {vehicle_id:"AMB-04",available:false,distance_km:1.2,capabilities:["general"]}
    ]});
    const a=d.assigned_vehicle;
    box.className="lab-results";
    box.innerHTML=`<div class="result-banner">${escapeHtml(d.classification)}</div>${a?`<div class="impact-row"><span>Suggested vehicle</span><strong>${escapeHtml(a.vehicle_id)}</strong></div><div class="impact-row"><span>Distance</span><strong>${a.distance_km} km</strong></div><div class="impact-row"><span>Capability match</span><strong>${a.specialty_capability_match?'YES':'NO'}</strong></div>`:'<b>No available demo vehicle</b>'}<p class="microcopy">${escapeHtml(d.message)}</p>`;
    addEvent("FLEET ALLOCATION",a?`${a.vehicle_id} ranked first in demo allocation`:"No available demo vehicle");
  }catch(e){box.textContent=e.message;}
}

async function runCityTwin(){
  const box=$("twinResults");box.textContent="Running network scenario…";
  try{
    const d=await apiPost("/api/digital-twin/run",{traffic_demand_percent:Number($("twinDemand").value),road_capacity_percent:Number($("twinCapacity").value),blocked_segments:Number($("twinBlock").value),ambulance_count:Number($("twinAmbulances").value)});
    box.className="lab-results";
    box.innerHTML=`<div class="result-banner">${escapeHtml(d.classification)}</div><div class="metric-grid">${[['Network delay',d.network_delay_minutes+' min'],['Mean queue',d.mean_queue_vehicles+' vehicles'],['Ambulance ETA',d.ambulance_eta_minutes+' min'],['Congestion index',d.congestion_index+'/100'],['Blocked links',d.blocked_segments],['Recovery estimate',d.recovery_minutes+' min']].map(x=>`<div class="metric-tile"><small>${escapeHtml(x[0])}</small><strong>${escapeHtml(String(x[1]))}</strong></div>`).join("")}</div><b>Representative corridor state</b><div class="segment-list">${d.corridors.map(c=>`<div class="segment-row"><div><b>${escapeHtml(c.name)}</b><small>${escapeHtml(c.region)} · ${escapeHtml(c.condition)}</small></div><span class="state-chip">${c.load_percent}% LOAD</span></div>`).join("")}</div><p class="microcopy">${escapeHtml(d.method_note)} ${escapeHtml(d.safety_note)}</p>`;
    addEvent("CITY DIGITAL TWIN",`Scenario completed · congestion index ${d.congestion_index}/100`);
  }catch(e){box.textContent=e.message;}
}
async function prepareCorridor(){
  const box=$("corridorResults");box.textContent="Preparing corridor sequence…";
  try{
    const d=await apiPost("/api/corridors/prepare",{ambulance_eta_minutes:Number($("corridorEta").value),downstream_capacity_percent:Number($("corridorCapacity").value),disruption:$("corridorDisruption").value});
    box.className="lab-results";
    box.innerHTML=`<div class="result-banner">${escapeHtml(d.classification)} · READINESS ${d.readiness_percent}%</div><div class="sequence-list">${d.sequence.map(s=>`<div class="sequence-row"><div><b>${escapeHtml(s.junction)}</b><small>Arrival in ${s.arrival_in_minutes} min · ${escapeHtml(s.action)}</small></div><span class="state-chip">${escapeHtml(s.state)}</span></div>`).join("")}</div><p class="microcopy">${escapeHtml(d.safety_note)}</p>`;
    addEvent("CORRIDOR ORCHESTRATION",`Readiness ${d.readiness_percent}% · ${d.sequence.length} reference junctions`);
  }catch(e){box.textContent=e.message;}
}
async function createPrearrival(){
  const box=$("prearrivalResults");box.textContent="Creating simulated pre-arrival record…";
  try{
    const d=await apiPost("/api/hospitals/prearrival",{mission_id:$("hospitalMissionRef").value,eta_minutes:Number($("hospitalEta").value),emergency_category:$("hospitalEmergency").value,hospital_name:$("hospital").selectedOptions[0]?.textContent||"Selected hospital"});
    box.className="lab-results";
    box.innerHTML=`<div class="result-banner">${escapeHtml(d.status)} · ${escapeHtml(d.classification)}</div><div class="impact-row"><span>Mission</span><strong>${escapeHtml(d.mission_id)}</strong></div><div class="impact-row"><span>Hospital</span><strong>${escapeHtml(d.hospital_name)}</strong></div><div class="impact-row"><span>ETA</span><strong>${d.eta_minutes} min</strong></div><p class="microcopy">${escapeHtml(d.notice)} ${escapeHtml(d.safety_note)}</p>`;
    addEvent("HOSPITAL COORDINATION",`Simulated pre-arrival record created for ${d.hospital_name}`);
  }catch(e){box.textContent=e.message;}
}
async function refreshAnalytics(){
  const box=$("analyticsResults");box.textContent="Loading capability summary…";
  try{
    const d=await apiGet("/api/analytics/summary");
    box.className="lab-results";
    box.innerHTML=`<div class="result-banner">${escapeHtml(d.classification)} · API ${escapeHtml(d.version)}</div><b>Available prototype modules</b><ul>${d.available_modules.map(x=>`<li>${escapeHtml(x)}</li>`).join("")}</ul><b>External integrations not connected</b><ul>${d.not_connected.map(x=>`<li>${escapeHtml(x)}</li>`).join("")}</ul><p class="microcopy">All simulated outputs are labelled. This is a decision-support prototype, not an emergency dispatch or traffic-control service.</p>`;
  }catch(e){box.textContent=e.message;}
}
function configureApi(){
  const current=API_BASE||"";
  const value=prompt("Paste your Render API service URL (example: https://resq-route-api.onrender.com)",current);
  if(value===null)return;
  const clean=value.trim().replace(/\/+$/,"");
  if(clean&&!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(clean)){toast("Enter a valid HTTPS Render URL");return;}
  API_BASE=clean;localStorage.setItem("resq_api_url",clean);
  toast(clean?"Render API URL saved. Checking connection…":"API URL cleared");
  checkBackend();
}
async function checkBackend(){
  const pill=$("liveStatus"),state=$("networkState");
  try{
    if(!API_BASE)throw new Error("API URL not configured");
    const d=await apiGet("/api/live/status");
    pill.classList.add("is-live");pill.querySelector("span").textContent="API ONLINE";
    state.textContent="BACKEND CONNECTED";
    $("lastUpdated").textContent="API CHECK · "+new Date().toLocaleTimeString();
    liveConfigured=!!d.tomtom_configured;
  }catch(e){
    pill.classList.remove("is-live");pill.querySelector("span").textContent="API OFFLINE";
    state.textContent="BACKEND NOT CONNECTED";
  }
}

function boot(){
  populate();initMap();
  $("configureApi").addEventListener("click",configureApi);
  $("runCommandCentre").addEventListener("click",runCommandCentre);
  $("runTwin").addEventListener("click",runCityTwin);
  $("prepareCorridor").addEventListener("click",prepareCorridor);
  $("sendPrearrival").addEventListener("click",createPrearrival);
  $("refreshAnalytics").addEventListener("click",refreshAnalytics);
  $("compareStrategies").addEventListener("click",runInterventionComparison);
  $("runFleetDemo").addEventListener("click",runFleetDemo);
  $("allocateFleet").addEventListener("click",allocateFleetDemo);
  $("runRecovery").addEventListener("click",runRecovery);$("dispatchForm").addEventListener("submit",dispatch);$("exportBtn").addEventListener("click",exportReport);
  checkBackend();refreshAnalytics();
  $("newCaseBtn").addEventListener("click",()=>{$("dispatchForm").reset();$("routeList").innerHTML='<div class="empty-state">Create a mission to calculate traffic-aware routes.</div>';toast("New mission ready")});
}
boot();
