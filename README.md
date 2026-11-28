# ResQ Route · Complete web application prototype v3.0

**Every Second Matters. Every Route Counts.**

ResQ Route is an emergency-mobility decision-support web application. The interface opens on Bengaluru and supports worldwide place search and a global map. It combines a live traffic overlay, live incident retrieval, traffic-aware route estimates, mapped hospital discovery, named Bengaluru junction references, route alternatives, corridor readiness rules, spillback checks and downloadable mission reports.

## Product capabilities

- Futuristic dark command-centre interface based on the supplied ResQ Route blueprint: deep navy surfaces, cyan/teal highlights, green operational states and compact data panels.
- Bengaluru-first map, worldwide place search, world view and browser geolocation (only after the visitor clicks Locate).
- OpenStreetMap basemap and global road/place labels.
- TomTom live traffic-flow tiles and traffic incident details when a TomTom key is configured on the backend.
- TomTom traffic-aware route calculation, alternate route options, distance, ETA and traffic delay when configured.
- OpenStreetMap / Overpass mapped hospital locations in the visible map area.
- Bengaluru hospital and named junction reference pins.
- Emergency dispatch workflow, specialty-aware hospital ranking, corridor readiness rule checks and downstream spillback warnings.
- Mission event stream and JSON report export.
- Responsive desktop/tablet/mobile layout.

## Important boundaries

This is a public web application and a live-data decision-support product, **not an authorized ambulance dispatch or traffic-control system**. The live traffic layer, incident feed and route ETA become live only after a valid TomTom key is configured. OpenStreetMap hospital and junction features are mapped geographic data, not live occupancy or signal telemetry. Hospital beds, ICU capacity, staff availability, acceptance, ambulance GPS and signal state are not connected. Junction readiness and spillback remain transparent planning rules, not operational commands. Do not use this system to make real emergency-care decisions. In India call 112 or 108.

## 1. Configure the live traffic provider

1. Create a TomTom developer account at <https://developer.tomtom.com/>.
2. Create an API key with access to **Traffic API** and **Routing API**. Review the provider's current plan, quotas and terms.
3. Deploy the backend to Render (next section).
4. In Render, open the `resq-route-api` service → **Environment** and add:
   - `TOMTOM_API_KEY` = your private TomTom key
   - `CORS_ORIGINS` = `*` initially, or your exact Netlify production URL after deployment
5. Save changes and redeploy. Verify `/api/live/status` returns `tomtom_configured: true`.

The key stays on the backend. Do not paste it into frontend JavaScript or commit it to GitHub.

## 2. Publish the backend on Render

1. Push the extracted project folder to a GitHub repository.
2. In Render choose **New → Blueprint** and connect the repository.
3. Render reads the root `render.yaml` and creates the FastAPI service from `backend/`.
4. Add the `TOMTOM_API_KEY` environment variable as described above.
5. After deploy, test `https://YOUR-RENDER-SERVICE.onrender.com/health` and `https://YOUR-RENDER-SERVICE.onrender.com/api/live/status`.

## 3. Publish the public website on Netlify

1. In `frontend/config.js`, set the API URL to your Render service URL, for example:

   ```js
   window.RESQ_API_BASE = "https://resq-route-api.onrender.com";
   ```

2. Commit and push the change to GitHub.
3. In Netlify choose **Add new site → Import an existing project** and connect the same repository.
4. Set **Base directory** to blank/root, **Build command** to blank, and **Publish directory** to `frontend`.
5. Deploy. Your Netlify URL is the public website people can open.
6. Once the Netlify URL is known, set Render's `CORS_ORIGINS` to that exact URL and redeploy the backend.

A custom domain can be attached in Netlify later.

## 4. Run locally

Backend:

```bash
cd backend
python -m venv .venv
# Windows: .venv\\Scripts\\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
# Windows PowerShell: $env:TOMTOM_API_KEY="your-key"
# macOS/Linux: export TOMTOM_API_KEY="your-key"
uvicorn main:app --reload
```

Frontend, in another terminal:

```bash
cd frontend
python -m http.server 5500
```

Open <http://localhost:5500>. Set `window.RESQ_API_BASE` in `frontend/config.js` if the API is not at `http://localhost:8000`.

## API endpoints

- `GET /health` — backend health
- `GET /api/live/status` — live provider configuration status
- `GET /api/traffic/flow/{z}/{x}/{y}.png` — proxied TomTom traffic-flow tile
- `GET /api/traffic/incidents?min_lon=...&min_lat=...&max_lon=...&max_lat=...` — live incident details
- `GET /api/route/live?...` — live traffic-aware routing
- `GET /api/osm/hospitals?...` — mapped hospitals in the requested viewport
- `POST /api/dispatch` — route recommendation, hospital specialty ranking and corridor rules
- `GET /docs` — interactive API documentation

## Production checklist before public launch

- Set TomTom API quotas, billing alerts and key restrictions in the provider dashboard.
- Set `CORS_ORIGINS` to the production domain rather than `*`.
- Use a persistent database and retention policy before storing identifiable patient or ambulance data. This version does not store patient records.
- Add authentication and role-based access before exposing operational dispatch workflows.
- Obtain formal hospital, ambulance operator and traffic-authority integrations and permission before claiming real dispatch, hospital acceptance, GPS tracking or signal control.
- Verify every hospital coordinate and junction reference. Curated Bengaluru junction pins are approximate references, not a complete verified signal inventory.
- Review OpenStreetMap, TomTom, Netlify and Render terms, attribution and quotas for your expected traffic.


## Bengaluru region-based selectors
Pickup locations and hospital destinations are grouped in the dispatch dropdowns by North, South, East, West and Central Bengaluru. Junction reference pins are also tagged with their corresponding broad region in map popups. These are practical geographic groupings based on the supplied coordinates, not official BBMP administrative boundaries. Some edge areas can reasonably be described differently depending on the source.

## Complete feature inventory (full project scope)

| Module | Included functionality |
|---|---|
| Emergency Dispatch | Pickup selection; destination hospital selection; emergency category (trauma/accident, cardiac, stroke, paediatric, maternity, general, burns); critical/urgent/standard priority; known disruption selection (accident/partial blockage, waterlogging, construction/lane restriction, signal failure, downstream spillback); specialty-match preference; mission creation and reset. |
| Bengaluru Location Directory | 65 curated pickup-area choices, grouped under North, South, East, West and Central Bengaluru. |
| Hospital Directory & Matching | 41 curated hospital reference entries; hospital destination dropdown grouped by the same five Bengaluru regions; indicative specialties; specialty-aware ranking; distance and match score; mapped hospital pins; live OpenStreetMap/Overpass hospital discovery in the visible map area. |
| Junction Directory & Map | 45 named Bengaluru junction reference pins; North/South/East/West/Central map filter; junction visibility toggle; map popups with region and corridor context; five-junction corridor readiness output after dispatch. |
| Global Geospatial View | Bengaluru-first map; worldwide place search; global map view; browser geolocation only after visitor permission; OpenStreetMap basemap and attribution. |
| Live Traffic & Incidents | TomTom traffic-flow tile overlay, incident feed and traffic-aware routing when a valid backend API key is configured; refresh control; provider connection status. |
| Route Intelligence | Primary and alternative routes; route geometry when returned by routing provider; distance; ETA; traffic delay when live data is configured; route risk; disruption exposure; recommended route highlighting. |
| Predictive Corridor Preparation | Readiness score for upcoming junctions; route preparation sequence; readiness display; rule-based decision support rather than actual signal commands. |
| Traffic Spillback Prevention | Downstream capacity/spillback rule check; warning/status and explanation; considers whether clearing an upstream junction could push vehicles into a blocked downstream segment. |
| Hospital Coordination | Specialty-aware destination ranking; hospital capability descriptions; estimated distance and match score; hospital coordination view. Live beds, ICU capacity, clinician availability and hospital acceptance are not connected. |
| Impact Analytics | Baseline ETA versus recommended ETA; estimated time difference; corridor readiness percentage; spillback status; route data source indicator (live provider or estimate). |
| Mission Transparency | Mission event stream for dispatch, route engine, hospital match, spillback, corridor and map events; latest events displayed in the dashboard. |
| Reporting | Downloadable JSON mission report containing the analysis result, request and generated timestamp. |
| Responsive Experience | Desktop, tablet and mobile layouts; dark navy/cyan/teal/green command-centre visual language. |
| Backend API | FastAPI service; health/status endpoints; TomTom traffic tile proxy; incident retrieval; live route endpoint; OSM hospital lookup; dispatch analysis; interactive API docs at `/docs`. |

### Bengaluru region selectors

- **Pickup location:** options are grouped into North Bengaluru, South Bengaluru, East Bengaluru, West Bengaluru and Central Bengaluru.
- **Destination hospital:** options are grouped into the same five regions.
- **Hospital map filter:** show all Bengaluru hospitals or only hospitals in one of the five regions.
- **Junction map filter:** show all Bengaluru junction reference pins or only pins in one of the five regions.
- The five-zone grouping is a practical geographic classification based on coordinates. It is not an official BBMP ward or zone boundary. Some edge locations may be classified differently by other geographic conventions.

### Data and safety boundaries

The curated directory currently contains 65 pickup areas, 41 hospital references and 45 named junction reference pins. These are planning/demo references, not a verified city-wide inventory. Some coordinates are approximate and some hospital locations may cluster closely. Hospital specialty labels are indicative and do not establish current service availability. The app does not connect to ambulance GPS, patient records, live bed/ICU counts, clinician rosters, hospital acceptance systems or authorized traffic-signal controllers. Route and corridor intelligence must be treated as decision-support/demo output. Live TomTom features require a valid API key and provider coverage. Do not use the prototype to make real emergency-care decisions; in India call 112 or 108.

## Orchestration prototype additions (v2.2)

The unified prototype adds three simulation-only backend workflows and matching UI panels:

- **Counterfactual intervention comparison** — `POST /api/interventions/compare` compares three deterministic strategies using ambulance ETA, normal-traffic delay, intervention-risk score, spillback penalty and recovery time. The weighted score is exposed in the response.
- **Fleet conflict check** — `POST /api/fleet/resolve-conflicts` ranks example missions by priority and detects shared junction names.
- **Traffic recovery estimate** — `POST /api/recovery/evaluate` estimates post-event recovery time from queued vehicles, affected junction count and downstream capacity.
- **Capability summary** — `GET /api/analytics/summary` identifies connected prototype modules and integrations that are not yet connected.

These additions are transparent rule-based demonstrations. They are **not** SUMO traffic simulation, trained AI predictions, verified live queue measurements, live ambulance allocation, or traffic-signal control. Do not use the illustrative results for real emergency operations. Live signal control requires authorised traffic-authority integration and safety approval. Hospital capacity and acceptance are not verified.

### New UI panels

After opening the dashboard, scroll below the mission event stream to find the Intervention Lab, Fleet Coordination demo and Traffic Recovery Planner. They call the backend APIs, so the backend must be running and `frontend/config.js` must point to its URL when deployed.

### Validation status

Backend Python syntax and frontend JavaScript syntax are checked during packaging. TomTom routing still requires a valid `TOMTOM_API_KEY`. The SUMO digital twin, OSMnx road-graph extraction, persistent mission database, WebSocket event stream and verified hospital integrations remain future development work, not completed features in this package.


## v3.0 expanded workspaces

The dashboard now includes:
- City network scenario model with representative Bengaluru corridors
- Counterfactual intervention comparison
- Predictive corridor preparation sequence
- Multi-ambulance shared-junction conflict demo
- Demo fleet allocation using supplied vehicle availability/capability
- Simulated hospital pre-arrival draft workflow
- Traffic recovery estimate and recovery sequence
- Platform capability and integration-status analytics
- In-dashboard **API URL** control to connect the frontend to the deployed Render service without editing JavaScript

### Important engineering boundary

This package is a feature-rich hackathon / research prototype, not an operational emergency response platform. The city network scenario model is a transparent deterministic model over representative corridor references. It is **not** a calibrated Bengaluru digital twin, microscopic SUMO simulation, live OSMnx extraction, or measured traffic prediction. The corridor, fleet, pre-arrival and recovery workflows are simulated decision-support demonstrations. No real ambulance is allocated, no hospital is contacted, and no traffic signal is controlled. There is no persistent mission database or live ambulance GPS connection.

To create a calibrated digital twin, a later engineering phase must obtain and validate a Bengaluru OSM road graph, build and calibrate a SUMO network and demand model, run repeatable scenarios, validate outputs against observed traffic, and integrate authorized operational feeds. Do not describe the current deterministic model as SUMO or AI.

### Render deployment (browser-only workflow)

1. Push the entire `ResQ-Route-Public-Launch` folder contents to the GitHub repository you want Render to deploy. Keep `render.yaml` at the repository root.
2. In Render select **New → Blueprint**, connect that repository, and let Render read `render.yaml`.
3. Create the `resq-route-api` web service. Its blueprint uses `backend/` as the service root and installs `backend/requirements.txt`.
4. `TOMTOM_API_KEY` is optional for basic API health and simulated modules. Add a valid TomTom key in Render Environment to enable live TomTom traffic and routing endpoints.
5. After deployment, open `https://YOUR-SERVICE.onrender.com/health`. It should return a healthy status.
6. Open `https://YOUR-SERVICE.onrender.com/docs` to inspect the API.
7. Open the Netlify website and click **API URL** in the top bar. Paste the Render HTTPS service URL. The website saves it in that browser.
8. If browser requests are blocked by CORS, set Render `CORS_ORIGINS` to the exact Netlify site URL and redeploy.

The backend does not need SUMO/OSMnx installed to start. Those are not included as runtime dependencies in this version because the current city scenario is a lightweight deterministic prototype, not those engines.
