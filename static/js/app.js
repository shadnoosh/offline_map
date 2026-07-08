/* Isfahan Offline Map — frontend logic
   - Renders local GeoJSON (converted from isfahan.gpkg) with an OpenStreetMap-like style
   - Address / POI search backed by /api/search
   - Click-to-drop pins persisted via /api/pins
*/

// ---------------------------------------------------------------- MAP INIT
const map = L.map('map', {
  center: [32.6546, 51.6680],
  zoom: 13,
  minZoom: 10,
  maxZoom: 19,
  zoomControl: true,
  preferCanvas: true,
});
L.control.scale({ imperial: false }).addTo(map);
const renderer = L.canvas({ padding: 0.5 });

// ---------------------------------------------------------------- STYLES

const LANDUSE_FILL = {
  residential: '#e3e1db', commercial: '#f2dad9', industrial: '#ebdbe8',
  retail: '#fdd7d7', farmland: '#eef0d5', farmyard: '#f0e6d2',
  cemetery: '#c9d7bd', military: '#f3d0c8', forest: '#c8e0b4',
  meadow: '#cdebb0', grass: '#cdebb0', park: '#c8e6b0',
  garden: '#cdebb0', wood: '#c8e0b4', quarry: '#d6d1c9',
};
const NATURAL_FILL = {
  water: '#aad3df', wetland: '#b7d6bd', wood: '#c8e0b4',
  scrub: '#c6d9a5', sand: '#f2e6c9', beach: '#f2e6c9',
};
const LEISURE_FILL = {
  park: '#c8e6b0', garden: '#cdebb0', pitch: '#aadba0',
  sports_centre: '#c9e6c1', stadium: '#c9e6c1', playground: '#e8f5c8',
  golf_course: '#c8e6b0', nature_reserve: '#c9e0b8',
};

const ROAD_STYLE = {
  motorway: { color: '#e892a2', casing: '#c34f6a', w: 5 },
  motorway_link: { color: '#e892a2', casing: '#c34f6a', w: 3 },
  trunk: { color: '#f9b29c', casing: '#c96b4d', w: 4.5 },
  trunk_link: { color: '#f9b29c', casing: '#c96b4d', w: 3 },
  primary: { color: '#fcd6a4', casing: '#c9974f', w: 4 },
  primary_link: { color: '#fcd6a4', casing: '#c9974f', w: 2.8 },
  secondary: { color: '#f7fabf', casing: '#c8b96a', w: 3.5 },
  secondary_link: { color: '#f7fabf', casing: '#c8b96a', w: 2.5 },
  tertiary: { color: '#ffffff', casing: '#c3bcae', w: 3 },
  tertiary_link: { color: '#ffffff', casing: '#c3bcae', w: 2.2 },
  unclassified: { color: '#ffffff', casing: '#c3bcae', w: 2.2 },
  residential: { color: '#ffffff', casing: '#c3bcae', w: 2.2 },
  living_street: { color: '#eeeeee', casing: '#c3bcae', w: 2 },
  service: { color: '#ffffff', casing: '#c9c2b6', w: 1.3 },
  pedestrian: { color: '#dcdcdc', casing: '#b9b2a4', w: 1.6 },
  track: { color: '#c9b491', casing: null, w: 1, dash: '3,3' },
  path: { color: '#a89f8f', casing: null, w: 1.2, dash: '2,3' },
  footway: { color: '#c39797', casing: null, w: 1.2, dash: '3,3' },
  cycleway: { color: '#9bb9e8', casing: null, w: 1.4, dash: '3,3' },
  steps: { color: '#c39797', casing: null, w: 1.5, dash: '1,2' },
};
const MAJOR_ROADS = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link']);
const MINOR_ROADS = new Set(['tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street']);
const PATH_ROADS = new Set(['service', 'pedestrian', 'track', 'path', 'footway', 'cycleway', 'steps']);

const POI_COLORS = {
  amenity: '#c96b4d', shop: '#6a8fc9', tourism: '#8f6ac9',
  leisure: '#5a9a4c', historic: '#a98a4c', office: '#5a7a9a',
};

function polygonStyleFor(props) {
  if (props.building) return { fillColor: '#d9d0c9', color: '#c3b8ac', weight: 1, fillOpacity: 0.9, kind: 'building' };
  if (props.natural && NATURAL_FILL[props.natural]) {
    return { fillColor: NATURAL_FILL[props.natural], color: 'rgba(0,0,0,0)', weight: 0, fillOpacity: 0.9, kind: 'natural' };
  }
  if (props.leisure && LEISURE_FILL[props.leisure]) {
    return { fillColor: LEISURE_FILL[props.leisure], color: 'rgba(0,0,0,0)', weight: 0, fillOpacity: 0.7, kind: 'leisure' };
  }
  if (props.landuse && LANDUSE_FILL[props.landuse]) {
    return { fillColor: LANDUSE_FILL[props.landuse], color: 'rgba(0,0,0,0)', weight: 0, fillOpacity: 0.7, kind: 'landuse' };
  }
  if (props.amenity === 'parking') {
    return { fillColor: '#e8dfa0', color: 'rgba(0,0,0,0)', weight: 0, fillOpacity: 0.6, kind: 'parking' };
  }
  if (props.aeroway) {
    return { fillColor: '#e2d6e8', color: 'rgba(0,0,0,0)', weight: 0, fillOpacity: 0.6, kind: 'aeroway' };
  }
  return null; // skip rendering unclassified polygons to avoid visual noise
}

// ---------------------------------------------------------------- LAYER GROUPS
const layers = {
  landuse: L.layerGroup(),
  water: L.layerGroup(),
  buildings: L.layerGroup(),
  majorRoads: L.layerGroup(),
  minorRoads: L.layerGroup(),
  pathRoads: L.layerGroup(),
  waterways: L.layerGroup(),
  railways: L.layerGroup(),
  pois: L.layerGroup(),
  placeLabels: L.layerGroup(),
};
// base always-on order (bottom to top)
layers.landuse.addTo(map);
layers.water.addTo(map);
layers.waterways.addTo(map);
layers.majorRoads.addTo(map);
layers.placeLabels.addTo(map);

function applyZoomVisibility() {
  const z = map.getZoom();
  toggle(layers.buildings, z >= 15);
  toggle(layers.minorRoads, z >= 13);
  toggle(layers.pathRoads, z >= 16);
  toggle(layers.railways, z >= 12);
  toggle(layers.pois, z >= 15);
}
function toggle(layer, on) {
  const has = map.hasLayer(layer);
  if (on && !has) layer.addTo(map);
  if (!on && has) map.removeLayer(layer);
}
map.on('zoomend', applyZoomVisibility);

// ---------------------------------------------------------------- LOAD DATA
async function loadGeoJSON(name) {
  const res = await fetch(`/static/data/${name}.geojson`);
  return res.json();
}

async function initData() {
  const [polygons, lines, multilines, points] = await Promise.all([
    loadGeoJSON('polygons'), loadGeoJSON('lines'), loadGeoJSON('multilines'), loadGeoJSON('points'),
  ]);

  // --- Polygons: landuse / natural / leisure / buildings ---
  L.geoJSON(polygons, {
    renderer,
    filter: f => !!polygonStyleFor(f.properties || {}),
    style: f => {
      const s = polygonStyleFor(f.properties);
      return { color: s.color, weight: s.weight, fillColor: s.fillColor, fillOpacity: s.fillOpacity };
    },
    onEachFeature: (f, layer) => {
      const s = polygonStyleFor(f.properties);
      const target = s.kind === 'building' ? layers.buildings
        : s.kind === 'natural' && f.properties.natural === 'water' ? layers.water
        : layers.landuse;
      target.addLayer(layer);
      const name = f.properties.name;
      if (name) layer.bindTooltip(name, { sticky: true, className: 'place-label' });
    },
  });

  // --- Lines: roads / railways / waterways ---
  function roadLayerFor(hw) {
    if (MAJOR_ROADS.has(hw)) return layers.majorRoads;
    if (MINOR_ROADS.has(hw)) return layers.minorRoads;
    if (PATH_ROADS.has(hw)) return layers.pathRoads;
    return null;
  }

  function addRoadFeature(f) {
    const p = f.properties;
    if (p.railway) {
      const gl = L.geoJSON(f, {
        renderer,
        style: { color: '#8a8578', weight: 2, dashArray: '1,5', opacity: 0.8 },
      });
      gl.eachLayer(l => layers.railways.addLayer(l));
      return;
    }
    if (p.waterway) {
      const gl = L.geoJSON(f, {
        renderer,
        style: { color: '#aad3df', weight: p.waterway === 'river' ? 3 : 1.5, opacity: 0.9 },
      });
      gl.eachLayer(l => layers.waterways.addLayer(l));
      return;
    }
    if (p.highway) {
      const style = ROAD_STYLE[p.highway];
      if (!style) return;
      const target = roadLayerFor(p.highway);
      if (!target) return;
      if (style.casing) {
        const casingLine = L.geoJSON(f, { renderer, style: { color: style.casing, weight: style.w + 1.6, opacity: 0.9, lineCap: 'round' } });
        casingLine.eachLayer(l => target.addLayer(l));
      }
      const mainLine = L.geoJSON(f, {
        renderer,
        style: { color: style.color, weight: style.w, opacity: 1, dashArray: style.dash || null, lineCap: 'round' },
      });
      mainLine.eachLayer(l => {
        target.addLayer(l);
        if (p.name) l.bindTooltip(p.name, { sticky: true, className: 'place-label' });
      });
    }
  }

  lines.features.forEach(addRoadFeature);
  multilines.features.forEach(addRoadFeature);

  // --- Points: POIs + place labels ---
  points.features.forEach(f => {
    const p = f.properties;
    const [lon, lat] = f.geometry.coordinates;
    if (p.place && ['city', 'town', 'suburb', 'village'].includes(p.place)) {
      const marker = L.marker([lat, lon], { opacity: 0 });
      marker.bindTooltip(p.name || p['name:en'] || '', {
        permanent: true, direction: 'center', className: 'place-label',
      });
      layers.placeLabels.addLayer(marker);
      return;
    }
    const catKey = ['amenity', 'shop', 'tourism', 'leisure', 'historic', 'office'].find(k => p[k]);
    if (!catKey) return;
    const color = POI_COLORS[catKey] || '#888';
    const marker = L.circleMarker([lat, lon], {
      renderer, radius: 4, weight: 1.5, color: '#fff', fillColor: color, fillOpacity: 1,
    });
    const label = p.name || p['name:en'];
    if (label) marker.bindTooltip(label, { direction: 'top', className: 'place-label' });
    marker.bindPopup(popupHtmlForPlace({ name: label, category: catKey + '=' + p[catKey], lat, lon }));
    layers.pois.addLayer(marker);
  });

  applyZoomVisibility();
}

function popupHtmlForPlace({ name, category, lat, lon }) {
  return `<div class="pin-popup">
    <div class="popup-title">${escapeHtml(name || 'Unnamed place')}</div>
    <div class="popup-note">${escapeHtml(category || '')}</div>
    <div class="popup-actions">
      <button onclick="window.__pinFromSearch(${lat},${lon},'${escapeAttr(name || '')}')">Pin this</button>
    </div>
  </div>`;
}

function escapeHtml(s) { return (s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function escapeAttr(s) { return escapeHtml(s).replace(/'/g, "\\'"); }

initData();

// ---------------------------------------------------------------- SEARCH
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');
let searchTimer = null;
let searchMarker = null;

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (q.length < 2) { hideResults(); return; }
  searchTimer = setTimeout(() => runSearch(q), 220);
});
document.addEventListener('click', e => {
  if (!e.target.closest('#search-wrap')) hideResults();
});

async function runSearch(q) {
  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
  const items = await res.json();
  renderResults(items);
}

function renderResults(items) {
  searchResults.innerHTML = '';
  searchResults.classList.remove('hidden');
  if (!items.length) {
    searchResults.innerHTML = '<div class="result-empty">No matches found</div>';
    return;
  }
  items.forEach(it => {
    const div = document.createElement('div');
    div.className = 'result-item';
    div.innerHTML = `<div class="result-name">${escapeHtml(it.name)}</div>
      <div class="result-meta">${escapeHtml(it.category)}${it.address ? ' · ' + escapeHtml(it.address) : ''}</div>`;
    div.addEventListener('click', () => selectResult(it));
    searchResults.appendChild(div);
  });
}

function hideResults() { searchResults.classList.add('hidden'); }

function selectResult(it) {
  hideResults();
  searchInput.value = it.name;
  map.flyTo([it.lat, it.lon], 17, { duration: 0.8 });
  if (searchMarker) map.removeLayer(searchMarker);
  searchMarker = L.marker([it.lat, it.lon]).addTo(map);
  searchMarker.bindPopup(popupHtmlForPlace(it)).openPopup();
}

window.__pinFromSearch = (lat, lon, name) => openPinPanel(lat, lon, name);

// ---------------------------------------------------------------- PIN MANAGEMENT
const pinPanel = document.getElementById('pin-panel');
const pinLabelInput = document.getElementById('pin-label-input');
const pinNoteInput = document.getElementById('pin-note-input');
let pendingLatLon = null;
const pinMarkers = new Map(); // id -> marker

map.on('click', e => {
  if (e.originalEvent && e.originalEvent.target && e.originalEvent.target.closest('.leaflet-marker-icon')) return;
  openPinPanel(e.latlng.lat, e.latlng.lng, '');
});

function openPinPanel(lat, lon, prefillLabel) {
  pendingLatLon = { lat, lon };
  pinLabelInput.value = prefillLabel || '';
  pinNoteInput.value = '';
  pinPanel.classList.remove('hidden');
  pinLabelInput.focus();
}
document.getElementById('pin-panel-close').addEventListener('click', closePinPanel);
document.getElementById('pin-cancel-btn').addEventListener('click', closePinPanel);
function closePinPanel() { pinPanel.classList.add('hidden'); pendingLatLon = null; }

document.getElementById('pin-save-btn').addEventListener('click', async () => {
  if (!pendingLatLon) return;
  const label = pinLabelInput.value.trim() || 'Untitled pin';
  const note = pinNoteInput.value.trim();
  const res = await fetch('/api/pins', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat: pendingLatLon.lat, lon: pendingLatLon.lon, label, note }),
  });
  const pin = await res.json();
  addPinMarker(pin);
  closePinPanel();
});

function addPinMarker(pin) {
  const marker = L.marker([pin.lat, pin.lon], { draggable: true }).addTo(map);
  marker.bindPopup(pinPopupHtml(pin));
  marker.on('dragend', async () => {
    const ll = marker.getLatLng();
    await fetch(`/api/pins/${pin.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: ll.lat, lon: ll.lng }),
    });
  });
  marker.on('popupopen', () => {
    const el = marker.getPopup().getElement();
    const delBtn = el.querySelector('.pin-delete');
    if (delBtn) delBtn.addEventListener('click', async () => {
      await fetch(`/api/pins/${pin.id}`, { method: 'DELETE' });
      map.removeLayer(marker);
      pinMarkers.delete(pin.id);
    });
  });
  pinMarkers.set(pin.id, marker);
}

function pinPopupHtml(pin) {
  return `<div class="pin-popup">
    <div class="popup-title">${escapeHtml(pin.label)}</div>
    ${pin.note ? `<div class="popup-note">${escapeHtml(pin.note)}</div>` : ''}
    <div class="popup-actions">
      <button class="danger pin-delete">Delete</button>
    </div>
  </div>`;
}

async function loadPins() {
  const res = await fetch('/api/pins');
  const pins = await res.json();
  pins.forEach(addPinMarker);
}
loadPins();
