// Exercise the real online-map.js without credentials, tiles, or WebGL.
// Markers retain the application's DOM and click handlers. Positions are synthetic.
(() => {
  class Overlay {
    constructor(options) {
      Object.assign(this, options);
      this.visible = true;
    }
    setMap(map) {
      this.content?.remove();
      if (this.content?.classList.contains('station-heat')) {
        this.map?.heat.delete(this);
        this.map = map;
        map?.heat.add(this);
      }
      if (map && this.content) map.root.append(this.content);
    }
    show() {
      this.visible = true;
      if (this.content) this.content.hidden = false;
    }
    hide() {
      this.visible = false;
      if (this.content) this.content.hidden = true;
    }
    on(name, handler) { this.content.addEventListener(name, handler); }
    getContent() { return this.content; }
    getPosition() { return this.position; }
    setPosition(point) { this.position = point; }
    setCenter(point) { this.center = point; }
    setPath(path) { this.path = path; }
  }

  class CircleMarker extends Overlay {
    setMap(map) {
      this.map?.circles.delete(this);
      this.map = map;
      map?.circles.add(this);
    }
    setRadius(r) { this.radius = r; }
  }
  class TileLayer extends Overlay {}
  TileLayer.Satellite = class extends TileLayer {
    on(name, handler) { if (name === 'complete') this.complete = handler; }
  };
  TileLayer.RoadNet = class extends TileLayer {};

  class TestMap extends EventTarget {
    constructor(id, options) {
      super();
      Object.assign(this, options);
      this.root = document.getElementById(id);
      this.root.style.paddingTop = '110px';
      this.circles = new Set();
      this.heat = new Set();
      window.testMap = this;
      if (!window.holdMapComplete) requestAnimationFrame(() => this.complete());
    }
    complete() { this.dispatchEvent(new Event('complete')); }
    on(name, handler) { this.addEventListener(name, handler); }
    off(name, handler) { this.removeEventListener(name, handler); }
    destroy() { this.root.replaceChildren(); }
    getSize() { return this.root.getBoundingClientRect(); }
    getZoom() { return this.zoom; }
    get satellite() { return this.layers.find(layer => layer instanceof TileLayer.Satellite); }
    layerVisibility() {
      return [TileLayer, TileLayer.Satellite, TileLayer.RoadNet].map(type =>
        this.layers.find(layer => layer.constructor === type)?.visible ?? false);
    }
    addLayer(layer) {
      this.layers.push(layer);
      if (layer instanceof TileLayer.Satellite && !window.holdSatellite) queueMicrotask(layer.complete);
    }
    removeLayer(layer) {
      this.layers = this.layers.filter(item => item !== layer);
    }
    setZoomAndCenter(zoom, center) {
      this.dispatchEvent(new Event('zoomstart'));
      Object.assign(this, { zoom, center });
    }
    setFitView(markers) {
      this.targets = markers;
      this.zoom = markers.length === 1 ? 11 : 5;
      this.dispatchEvent(new Event('zoomend'));
    }
    getRotation() { return this.rotation; }
    setRotation(angle) { this.rotation = angle; }
    setPitch(angle) { this.pitch = angle; }
    addControl() {}
    resize() {}
  }

  window.AMap = {
    Map: TestMap, TileLayer, CircleMarker, Marker: Overlay, Polyline: Overlay, Circle: Overlay,
    Pixel: class {}, Scale: class {}, ToolBar: class {},
  };
})();
