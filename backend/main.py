import os
from math import radians, sin, cos, asin, sqrt
from datetime import datetime, timezone
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

APP_VERSION = "3.0.0"
TOMTOM_KEY = os.getenv("TOMTOM_API_KEY", "").strip()
OVERPASS_URL = os.getenv("OVERPASS_URL", "https://overpass-api.de/api/interpreter")

app = FastAPI(
    title="ResQ Route API",
    version=APP_VERSION,
    description="Emergency mobility intelligence API with live traffic routing and incident feeds.",
)
allowed_origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "*").split(",") if x.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)

Category = Literal["trauma", "cardiac", "stroke", "paediatric", "maternity", "general", "burns"]
Priority = Literal["critical", "urgent", "standard"]
Disruption = Literal["none", "accident", "waterlogging", "construction", "signal", "spillback"]

class Place(BaseModel):
    name: str
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)

class DispatchRequest(BaseModel):
    pickup: Place
    hospital: Place
    category: Category
    priority: Priority
    disruption: Disruption = "none"
    prefer_specialist: bool = True

HOSPITAL_CATALOG = [
    {"name":"Victoria Hospital · KR Market","lat":12.9634,"lon":77.5748,"specialties":["trauma","general","burns"]},
    {"name":"Bowring & Lady Curzon Hospital · Shivajinagar","lat":12.9845,"lon":77.6050,"specialties":["general","trauma","paediatric"]},
    {"name":"St. John's Medical College Hospital · Koramangala","lat":12.9270,"lon":77.6270,"specialties":["trauma","cardiac","paediatric","maternity","general"]},
    {"name":"NIMHANS · Hosur Road","lat":12.9430,"lon":77.5960,"specialties":["stroke","general","trauma"]},
    {"name":"Sri Jayadeva Institute · Bannerghatta Road","lat":12.8990,"lon":77.5990,"specialties":["cardiac"]},
    {"name":"Kidwai Memorial Institute of Oncology · Dharmaram","lat":12.9380,"lon":77.5990,"specialties":["general"]},
    {"name":"Apollo Hospitals · Bannerghatta Road","lat":12.8950,"lon":77.5990,"specialties":["cardiac","trauma","stroke","paediatric","maternity","general"]},
    {"name":"Fortis Hospital · Bannerghatta Road","lat":12.8955,"lon":77.5995,"specialties":["cardiac","trauma","stroke","general"]},
    {"name":"Manipal Hospital · Old Airport Road","lat":12.9580,"lon":77.6480,"specialties":["cardiac","trauma","stroke","paediatric","maternity","general"]},
    {"name":"Sakra World Hospital · Marathahalli","lat":12.9250,"lon":77.6760,"specialties":["cardiac","trauma","stroke","general"]},
    {"name":"Aster CMI Hospital · Hebbal","lat":13.0550,"lon":77.5920,"specialties":["cardiac","trauma","stroke","general"]},
    {"name":"Bangalore Baptist Hospital · Hebbal","lat":13.0350,"lon":77.5970,"specialties":["trauma","general","paediatric","maternity"]},
    {"name":"Ramaiah Memorial Hospital · Mathikere","lat":13.0300,"lon":77.5700,"specialties":["trauma","cardiac","general"]},
    {"name":"Narayana Health City · Bommasandra","lat":12.8000,"lon":77.7000,"specialties":["cardiac","trauma","paediatric","general"]},
    {"name":"Aster RV Hospital · JP Nagar","lat":12.9060,"lon":77.5850,"specialties":["cardiac","trauma","stroke","general"]},
]

async def tomtom_get(url: str, params: dict):
    if not TOMTOM_KEY:
        raise HTTPException(status_code=503, detail="Live traffic is not configured. Add TOMTOM_API_KEY to the backend environment.")
    params = {**params, "key": TOMTOM_KEY}
    try:
        async with httpx.AsyncClient(timeout=18.0) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
            return response
    except httpx.HTTPStatusError as exc:
        detail = "Traffic provider rejected the request. Check the API key, product access and quota."
        raise HTTPException(status_code=502, detail=detail) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Traffic provider is temporarily unreachable.") from exc

def haversine(a: Place, b: Place) -> float:
    lat1, lon1, lat2, lon2 = map(radians, [a.lat, a.lon, b.lat, b.lon])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 6371 * 2 * asin(sqrt(h))

@app.get("/")
def root():
    return {"service": "ResQ Route API", "status": "online", "version": APP_VERSION}

@app.get("/health")
def health():
    return {"status": "healthy", "timestamp": datetime.now(timezone.utc).isoformat()}

@app.get("/api/live/status")
def live_status():
    return {
        "api": "online",
        "tomtom_configured": bool(TOMTOM_KEY),
        "traffic_routing": bool(TOMTOM_KEY),
        "traffic_incidents": bool(TOMTOM_KEY),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "message": "TomTom live traffic connected" if TOMTOM_KEY else "Add TOMTOM_API_KEY on the backend to activate live traffic",
    }

@app.get("/api/traffic/flow/{z}/{x}/{y}.png")
async def traffic_flow_tile(z: int, x: int, y: int):
    if z < 0 or z > 22 or x < 0 or y < 0:
        raise HTTPException(status_code=400, detail="Invalid map tile coordinates")
    response = await tomtom_get(
        f"https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.png",
        {"tileSize": 256},
    )
    return Response(content=response.content, media_type="image/png", headers={"Cache-Control": "public, max-age=60"})

@app.get("/api/traffic/incidents")
async def traffic_incidents(
    min_lon: float = Query(...), min_lat: float = Query(...),
    max_lon: float = Query(...), max_lat: float = Query(...),
):
    if min_lon >= max_lon or min_lat >= max_lat:
        raise HTTPException(status_code=400, detail="Invalid bounding box")
    # TomTom v5 incident endpoint supports up to 10,000 km² per bounding box.
    bbox = f"{min_lon},{min_lat},{max_lon},{max_lat}"
    response = await tomtom_get(
        "https://api.tomtom.com/traffic/services/5/incidentDetails",
        {
            "bbox": bbox,
            "fields": "{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},from,to,delay,length,roadNumbers,lastReportTime}}}",
            "language": "en-GB",
            "timeValidityFilter": "present",
        },
    )
    return response.json()

@app.get("/api/route/live")
async def live_route(
    origin_lat: float = Query(..., ge=-90, le=90), origin_lon: float = Query(..., ge=-180, le=180),
    dest_lat: float = Query(..., ge=-90, le=90), dest_lon: float = Query(..., ge=-180, le=180),
):
    # TomTom routing location order is latitude,longitude.
    locations = f"{origin_lat},{origin_lon}:{dest_lat},{dest_lon}"
    response = await tomtom_get(
        f"https://api.tomtom.com/routing/1/calculateRoute/{locations}/json",
        {"routeType": "fastest", "traffic": "true", "departAt": "now", "maxAlternatives": 2, "computeTravelTimeFor": "all", "routeRepresentation": "polyline"},
    )
    data = response.json()
    routes = []
    for idx, route in enumerate(data.get("routes", [])):
        summary = route.get("summary", {})
        legs = route.get("legs", [])
        points = []
        for leg in legs:
            points.extend([[p.get("longitude"), p.get("latitude")] for p in leg.get("points", [])])
        seconds = summary.get("liveTrafficIncidentsTravelTimeInSeconds") or summary.get("travelTimeInSeconds") or 0
        no_traffic = summary.get("noTrafficTravelTimeInSeconds") or summary.get("historicTrafficTravelTimeInSeconds") or seconds
        delay = summary.get("trafficDelayInSeconds", max(0, seconds - no_traffic))
        routes.append({
            "id": chr(65 + idx), "name": f"Live route {idx + 1}",
            "eta_minutes": round(seconds / 60, 1),
            "distance_km": round(summary.get("lengthInMeters", 0) / 1000, 1),
            "traffic_delay_minutes": round(delay / 60, 1),
            "risk": "HIGH" if delay > 900 else "MEDIUM" if delay > 240 else "LOW",
            "disruption_exposure": "LIVE FEED",
            "description": "TomTom live-traffic travel-time estimate",
            "geometry": {"type": "LineString", "coordinates": points},
            "source": "TomTom Routing API · live traffic",
        })
    if not routes:
        raise HTTPException(status_code=502, detail="No live route returned by the routing provider")
    routes.sort(key=lambda r: r["eta_minutes"] + (4 if r["risk"] == "HIGH" else 1 if r["risk"] == "MEDIUM" else 0))
    return {"routes": routes, "selected_route": routes[0]["id"], "source": "TomTom live traffic routing", "generated_at": datetime.now(timezone.utc).isoformat()}

@app.get("/api/osm/hospitals")
async def osm_hospitals(min_lon: float, min_lat: float, max_lon: float, max_lat: float):
    # OSM map data, not hospital occupancy/acceptance data.
    bbox = f"{min_lat},{min_lon},{max_lat},{max_lon}"
    query = f"[out:json][timeout:20];(node[amenity=hospital]({bbox});way[amenity=hospital]({bbox});relation[amenity=hospital]({bbox});node[healthcare=hospital]({bbox});way[healthcare=hospital]({bbox}););out center tags;"
    try:
        async with httpx.AsyncClient(timeout=24.0, headers={"User-Agent": "ResQRoute/2.0 emergency-mobility-research"}) as client:
            r = await client.post(OVERPASS_URL, data={"data": query})
            r.raise_for_status()
            data = r.json()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="OpenStreetMap hospital query is temporarily unavailable") from exc
    places = []
    for el in data.get("elements", []):
        tags = el.get("tags", {})
        lat = el.get("lat", el.get("center", {}).get("lat"))
        lon = el.get("lon", el.get("center", {}).get("lon"))
        if lat is not None and lon is not None:
            places.append({"id": el.get("id"), "name": tags.get("name", "Unnamed mapped hospital"), "lat": lat, "lon": lon, "operator": tags.get("operator"), "emergency": tags.get("emergency"), "source": "OpenStreetMap"})
    return {"hospitals": places, "source": "OpenStreetMap / Overpass", "count": len(places), "generated_at": datetime.now(timezone.utc).isoformat()}

@app.post("/api/dispatch")
async def dispatch(req: DispatchRequest):
    distance = haversine(req.pickup, req.hospital)
    live_data = None
    if TOMTOM_KEY:
        try:
            live_data = await live_route(req.pickup.lat, req.pickup.lon, req.hospital.lat, req.hospital.lon)
        except HTTPException:
            # Keep the dispatch endpoint useful if the live provider is briefly down,
            # but explicitly label the resulting calculation as an estimate.
            live_data = None
    if live_data:
        routes = live_data["routes"]
        selected = next(r for r in routes if r["id"] == live_data["selected_route"])
        baseline = round(distance * 3.8 + 8, 1)  # illustrative comparison only
        source = "LIVE TRAFFIC · TOMTOM"
        eta = selected["eta_minutes"]
        route_risk = selected["risk"]
    else:
        base = max(4.0, distance * 3.6 + 4)
        penalty = {"none": 0, "accident": 5, "waterlogging": 4, "construction": 3, "signal": 3, "spillback": 4}[req.disruption]
        routes = [
            {"id":"A","name":"Route A","eta_minutes":round(base + penalty, 1),"distance_km":round(distance*1.16,1),"traffic_delay_minutes":None,"risk":"MEDIUM" if req.disruption != "none" else "LOW","disruption_exposure":"MANUAL INPUT","description":"Estimated fallback · live route provider unavailable","geometry":None},
            {"id":"B","name":"Route B","eta_minutes":round(base+3,1),"distance_km":round(distance*1.28,1),"traffic_delay_minutes":None,"risk":"LOW","disruption_exposure":"MANUAL INPUT","description":"Alternative distance estimate","geometry":None},
            {"id":"C","name":"Route C","eta_minutes":round(base+6,1),"distance_km":round(distance*1.4,1),"traffic_delay_minutes":None,"risk":"LOW","disruption_exposure":"MANUAL INPUT","description":"Backup distance estimate","geometry":None},
        ]
        selected = routes[0]
        baseline = round(base + 8, 1)
        source = "ESTIMATE · LIVE ROUTING UNAVAILABLE"
        eta = selected["eta_minutes"]
        route_risk = selected["risk"]

    ranked = []
    for h in HOSPITAL_CATALOG:
        hd = haversine(req.pickup, Place(name=h["name"], lat=h["lat"], lon=h["lon"]))
        match = req.category in h["specialties"]
        score_value = (70 if match else 25) + max(0, 20-hd)*1.2 + (8 if h["name"] == req.hospital.name else 0)
        ranked.append({"name":h["name"],"specialties":h["specialties"],"match_score":round(min(99,score_value)),"distance_km":round(hd,1),"reason":"Indicative specialty label match; live capacity not verified" if match else "Nearby option; specialty match not confirmed"})
    ranked.sort(key=(lambda x: x["match_score"]) if req.prefer_specialist else (lambda x: -x["distance_km"]), reverse=True)

    # The junction readiness model remains transparent decision support, not live signal telemetry.
    junctions = []
    for i, name in enumerate(["Pickup approach", "Corridor junction 1", "Corridor junction 2", "Downstream junction", "Hospital approach"]):
        readiness = 90
        if req.disruption != "none" and i == 2: readiness = 38
        if i == 3 and route_risk == "HIGH": readiness = 52
        status = "ATTENTION" if readiness < 45 else "PREPARED" if readiness >= 75 else "MONITOR"
        junctions.append({"name":name,"readiness_percent":readiness,"status":status})
    ready = round(sum(j["readiness_percent"] for j in junctions) / len(junctions))
    spill = req.disruption == "spillback" or route_risk == "HIGH"
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "routes": routes, "selected_route": selected["id"],
        "recommended_eta_minutes": eta, "baseline_eta_minutes": baseline,
        "route_risk": route_risk, "corridor_readiness_percent": ready,
        "junctions": junctions,
        "spillback": {"status":"WATCH" if spill else "CHECK PASSED", "message":"Potential downstream congestion requires operator review; no signal action is taken." if spill else "Rule-based downstream capacity check completed; no signal action is taken."},
        "hospital_matches": ranked[:5],
        "data_source": source,
        "live_traffic": bool(live_data),
        "disclaimer": "Live route estimates are from TomTom when configured. Junction readiness is a decision-support score; hospital occupancy and acceptance are not connected; no traffic signals or ambulances are controlled.",
    }

# ---------------------------------------------------------------------------
# ResQ Route orchestration prototype (simulation-only decision support)
# ---------------------------------------------------------------------------
from typing import List

class ScenarioRequest(BaseModel):
    ambulance_eta_minutes: float = Field(default=18, ge=1, le=240)
    normal_traffic_delay_minutes: float = Field(default=12, ge=0, le=240)
    downstream_capacity_percent: float = Field(default=65, ge=0, le=100)
    disruption: Disruption = "none"
    other_emergency_present: bool = False

class FleetMission(BaseModel):
    mission_id: str
    priority: Priority
    eta_minutes: float = Field(ge=0, le=300)
    junctions: List[str] = []

class FleetRequest(BaseModel):
    missions: List[FleetMission] = Field(min_length=1, max_length=20)

class RecoveryRequest(BaseModel):
    queued_vehicles: int = Field(default=80, ge=0, le=10000)
    affected_junctions: int = Field(default=3, ge=0, le=100)
    downstream_capacity_percent: float = Field(default=70, ge=0, le=100)

@app.post("/api/interventions/compare")
def compare_interventions(req: ScenarioRequest):
    """Compare transparent illustrative strategies; no real traffic control occurs."""
    penalty = {"none":0,"accident":4,"waterlogging":5,"construction":3,"signal":3,"spillback":6}[req.disruption]
    strategies = [
        {"id":"A","name":"Prioritise current corridor","eta":req.ambulance_eta_minutes+penalty,"traffic":req.normal_traffic_delay_minutes+2.5,"risk":18+penalty*4,"spillback":1 if req.downstream_capacity_percent<55 else 0,"recovery":8},
        {"id":"B","name":"Coordinate diversion + downstream release","eta":max(1,req.ambulance_eta_minutes-3+penalty*.35),"traffic":max(0,req.normal_traffic_delay_minutes-3),"risk":12+penalty*2,"spillback":0 if req.downstream_capacity_percent>=35 else 2,"recovery":6},
        {"id":"C","name":"Hold upstream traffic until space clears","eta":req.ambulance_eta_minutes+1.5+penalty*.5,"traffic":max(0,req.normal_traffic_delay_minutes-5),"risk":9+penalty*1.5,"spillback":0 if req.downstream_capacity_percent>=25 else 1,"recovery":5},
    ]
    for s in strategies:
        s["score"] = round(s["eta"]*.50+s["traffic"]*.20+s["risk"]*.20+s["recovery"]*.10+s["spillback"]*8,2)
        s["feasible"] = not (req.downstream_capacity_percent<15 and s["spillback"]>0)
        s["classification"] = "SIMULATED"
    feasible=[s for s in strategies if s["feasible"]]
    recommended=min(feasible or strategies,key=lambda x:x["score"])
    return {"classification":"SIMULATED SCENARIO · NOT LIVE TRAFFIC","objective":"Lower score is better: 50% ambulance ETA, 20% normal-traffic delay, 20% intervention risk, 10% recovery time, plus spillback penalty.","recommended_strategy":recommended["id"],"strategies":sorted(strategies,key=lambda x:x["score"]),"safety_note":"Illustrative deterministic model. Validate with SUMO and field data before operational use. No signals or vehicles are controlled."}

@app.post("/api/fleet/resolve-conflicts")
def resolve_fleet(req: FleetRequest):
    priority_rank={"critical":0,"urgent":1,"standard":2}
    ordered=sorted(req.missions,key=lambda m:(priority_rank[m.priority],m.eta_minutes))
    reservations={}
    for mission in ordered:
        for junction in mission.junctions: reservations.setdefault(junction,[]).append(mission.mission_id)
    conflicts=[{"junction":j,"missions":ids,"resolution":"Prioritise highest-priority mission; review alternate corridor for others"} for j,ids in reservations.items() if len(ids)>1]
    return {"classification":"SIMULATED FLEET COORDINATION","mission_order":[{"mission_id":m.mission_id,"priority":m.priority,"eta_minutes":m.eta_minutes} for m in ordered],"shared_junction_conflicts":conflicts,"operator_action_required":bool(conflicts),"safety_note":"Conflict detection only. It does not assign real ambulances or reserve/control road space."}

@app.post("/api/recovery/evaluate")
def evaluate_recovery(req: RecoveryRequest):
    capacity_factor=max(.2,req.downstream_capacity_percent/100)
    minutes=round((req.queued_vehicles/25+req.affected_junctions*1.5)/capacity_factor,1)
    return {"classification":"SIMULATED POST-EMERGENCY RECOVERY","queued_vehicles":req.queued_vehicles,"affected_junctions":req.affected_junctions,"estimated_recovery_minutes":minutes,"recommended_sequence":["Confirm ambulance has cleared the corridor","Release temporary restrictions junction by junction","Prioritise downstream queue discharge","Monitor adjacent junctions for secondary spillback","Return to normal signal plan after queues stabilise"],"safety_note":"Illustrative estimate only. Real signal restoration requires traffic-authority control and verified telemetry."}

@app.get("/api/analytics/summary-legacy")
def analytics_summary():
    return {"classification":"PROTOTYPE CAPABILITY SUMMARY","available_modules":["Emergency dispatch","TomTom live routing when configured","Hospital specialty matching (indicative)","Junction readiness rules","Counterfactual strategy comparison (simulated)","Shared-junction fleet conflict detection (simulated)","Traffic recovery estimate (simulated)"],"not_connected":["Live ambulance GPS","Verified hospital beds/ICU availability","Live junction signal telemetry/control","SUMO microscopic traffic simulation"],"version":APP_VERSION}


# ---------------------------------------------------------------------------
# ResQ Route v3.0 prototype services: network model, corridor and coordination
# These endpoints are deterministic scenario tools, not live city control.
# ---------------------------------------------------------------------------
from typing import List

class DigitalTwinRequest(BaseModel):
    traffic_demand_percent: float = Field(default=100, ge=10, le=200)
    road_capacity_percent: float = Field(default=80, ge=10, le=150)
    blocked_segments: int = Field(default=0, ge=0, le=3)
    ambulance_count: int = Field(default=1, ge=1, le=10)

class CorridorRequest(BaseModel):
    ambulance_eta_minutes: float = Field(default=12, ge=1, le=120)
    downstream_capacity_percent: float = Field(default=70, ge=0, le=100)
    disruption: Disruption = "none"

class PrearrivalRequest(BaseModel):
    mission_id: str = Field(min_length=1, max_length=80)
    eta_minutes: float = Field(ge=1, le=240)
    emergency_category: Category
    hospital_name: str = Field(min_length=1, max_length=160)

class AllocationVehicle(BaseModel):
    vehicle_id: str
    available: bool = True
    distance_km: float = Field(ge=0, le=500)
    capabilities: List[Category] = []

class AllocationRequest(BaseModel):
    emergency_category: Category
    priority: Priority
    vehicles: List[AllocationVehicle] = Field(min_length=1, max_length=100)

@app.get("/api/digital-twin/network")
def digital_twin_network():
    return {
        "classification":"REFERENCE NETWORK MODEL · NOT LIVE TELEMETRY",
        "nodes":["Silk Board","Iblur","Agara","Bellandur","Marathahalli Bridge","Hebbal","Mekhri Circle","KR Puram Tin Factory","Yeshwanthpur","Mysuru Bank"],
        "corridors":[
            {"name":"Silk Board–Iblur–Agara","region":"South / East Bengaluru","length_km":6.2},
            {"name":"Hebbal–Mekhri Circle","region":"North Bengaluru","length_km":4.8},
            {"name":"KR Puram–Marathahalli","region":"East Bengaluru","length_km":8.1},
            {"name":"Yeshwanthpur–Mysuru Bank","region":"West / Central Bengaluru","length_km":9.4}
        ],
        "method_note":"Curated representative corridor topology. Full OSMnx extraction and SUMO network calibration are not included in this deployment."
    }

@app.post("/api/digital-twin/run")
def run_digital_twin(req: DigitalTwinRequest):
    corridors=[
        ("Silk Board–Iblur–Agara","South / East Bengaluru",72),
        ("Hebbal–Mekhri Circle","North Bengaluru",55),
        ("KR Puram–Marathahalli","East Bengaluru",81),
        ("Yeshwanthpur–Mysuru Bank","West / Central Bengaluru",48),
    ]
    demand=req.traffic_demand_percent/100
    capacity=req.road_capacity_percent/100
    results=[]
    for i,(name,region,base) in enumerate(corridors):
        load=max(8,min(160,round(base*demand/max(.25,capacity)+(18 if i<req.blocked_segments else 0))))
        condition="BLOCKED / DETOUR REQUIRED" if i<req.blocked_segments else "HIGH LOAD" if load>=100 else "MODERATE" if load>=65 else "FLOWING"
        results.append({"name":name,"region":region,"load_percent":load,"condition":condition})
    mean_load=sum(x["load_percent"] for x in results)/len(results)
    congestion=min(100,round(max(0,mean_load-35)*1.25))
    queue=round(max(0,(mean_load-30)/2.5))
    eta=round(8+mean_load/18+req.blocked_segments*2+req.ambulance_count*.8,1)
    delay=round(max(1,mean_load/13+req.blocked_segments*2),1)
    recovery=round(max(3,queue/4+req.blocked_segments*2+req.ambulance_count),1)
    return {
        "classification":"SIMULATED CITY NETWORK SCENARIO",
        "traffic_demand_percent":req.traffic_demand_percent,
        "road_capacity_percent":req.road_capacity_percent,
        "blocked_segments":req.blocked_segments,
        "ambulance_count":req.ambulance_count,
        "network_delay_minutes":delay,
        "mean_queue_vehicles":queue,
        "ambulance_eta_minutes":eta,
        "congestion_index":congestion,
        "recovery_minutes":recovery,
        "corridors":results,
        "method_note":"Transparent deterministic corridor-load model using representative Bengaluru reference corridors. It is not a calibrated microscopic traffic simulation and does not represent measured traffic.",
        "safety_note":"Scenario output only. No vehicles, junctions or traffic signals are controlled."
    }

@app.post("/api/corridors/prepare")
def prepare_corridor(req: CorridorRequest):
    names=["Pickup approach","Silk Board","Iblur","Agara","Hospital approach"]
    penalty={"none":0,"accident":18,"waterlogging":22,"construction":12,"signal":20,"spillback":28}[req.disruption]
    sequence=[]
    for i,name in enumerate(names):
        arrival=round(req.ambulance_eta_minutes*(i+1)/len(names),1)
        capacity=req.downstream_capacity_percent-penalty-(12 if i==3 else 0)
        state="READY" if capacity>=65 else "MONITOR" if capacity>=35 else "HOLD / OPERATOR REVIEW"
        action="Confirm downstream exit space" if i in (2,3) else "Prepare approach and monitor queue"
        if state=="HOLD / OPERATOR REVIEW": action="Do not release traffic until downstream capacity is verified"
        sequence.append({"junction":name,"arrival_in_minutes":arrival,"state":state,"action":action})
    readiness=round(sum(100 if x["state"]=="READY" else 60 if x["state"]=="MONITOR" else 25 for x in sequence)/len(sequence))
    return {"classification":"SIMULATED CORRIDOR PREPARATION","readiness_percent":readiness,"sequence":sequence,"safety_note":"Arrival windows and readiness are estimated. No live signal telemetry or signal-control command is connected; operator approval and verified road conditions are required."}

@app.post("/api/hospitals/prearrival")
def hospital_prearrival(req: PrearrivalRequest):
    return {
        "classification":"SIMULATED PRE-ARRIVAL WORKFLOW",
        "status":"DRAFT · NOT SENT",
        "mission_id":req.mission_id,
        "hospital_name":req.hospital_name,
        "eta_minutes":req.eta_minutes,
        "emergency_category":req.emergency_category,
        "notice":f"Draft notification prepared for {req.hospital_name}: {req.emergency_category} case, estimated arrival in {req.eta_minutes} minutes.",
        "safety_note":"No hospital, doctor, bed-management system or emergency department was contacted. This record is not persisted."
    }

@app.post("/api/fleet/allocate")
def allocate_fleet(req: AllocationRequest):
    eligible=[v for v in req.vehicles if v.available]
    ranked=sorted(eligible,key=lambda v:(0 if req.emergency_category in v.capabilities else 1,v.distance_km))
    if not ranked:
        return {"classification":"SIMULATED FLEET ALLOCATION","assigned_vehicle":None,"alternatives":[],"message":"No available demo vehicle supplied."}
    chosen=ranked[0]
    return {
        "classification":"SIMULATED FLEET ALLOCATION",
        "assigned_vehicle":{"vehicle_id":chosen.vehicle_id,"distance_km":chosen.distance_km,"specialty_capability_match":req.emergency_category in chosen.capabilities},
        "alternatives":[{"vehicle_id":v.vehicle_id,"distance_km":v.distance_km,"specialty_capability_match":req.emergency_category in v.capabilities} for v in ranked[1:]],
        "priority":req.priority,
        "message":"Illustrative assignment based only on supplied demo availability, distance and capability. No real ambulance is dispatched."
    }

@app.get("/api/analytics/summary")
def analytics_summary_v3():
    return {
        "classification":"RESQ ROUTE PROTOTYPE CAPABILITY SUMMARY",
        "version":"3.0.0",
        "available_modules":[
            "Emergency dispatch and route analysis",
            "Bengaluru reference locations, hospitals and junctions",
            "TomTom live routing and traffic feeds when API key configured",
            "Hospital specialty matching using indicative directory data",
            "Rule-based junction readiness and spillback checks",
            "Counterfactual intervention comparison (deterministic model)",
            "City network scenario model (representative corridors)",
            "Predictive corridor preparation (estimated arrival windows)",
            "Multi-ambulance shared-junction conflict detection",
            "Demo fleet allocation using supplied vehicle data",
            "Simulated hospital pre-arrival draft workflow",
            "Post-emergency traffic recovery estimate",
            "Mission event stream and JSON report export"
        ],
        "not_connected":[
            "Calibrated SUMO microscopic Bengaluru simulation",
            "Automated OSMnx road graph extraction in production",
            "Live ambulance GPS and real fleet dispatch",
            "Verified hospital bed, ICU, doctor or acceptance feeds",
            "Live junction signal telemetry or signal control",
            "Persistent database and historical mission store",
            "Hospital notification delivery",
            "Operational authority approval and safety certification"
        ],
        "data_labels":{"live":"Provider response when configured","estimated":"Rule-based calculation","simulated":"Deterministic scenario model","reference":"Curated map point, not verified operational infrastructure"}
    }
