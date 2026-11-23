// Generated from app/src/dev/rooms/scene.room by app/scripts/compile-rooms.mjs; do not edit.
// @ts-nocheck
/* eslint-disable */
export const room = {
  id: "scene",
  pages: [{"name":"main","tree":{"type":"canvas","id":"n1","props":{"rows":56},"children":[{"type":"card","id":"n2","props":{"color":"lavender","radius":"l","shadow":"none"},"cell":{"x":0,"y":0,"w":48,"h":56}},{"type":"card","id":"n3","props":{"color":"cream","padding":"s"},"cell":{"x":2,"y":2,"w":28,"h":10},"children":[{"type":"text","id":"n4","props":{"role":"headline"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.scene.sign"}]}}]}]},{"type":"me","id":"n5","props":{"size":"m"},"cell":{"x":2,"y":30,"w":16,"h":16}},{"type":"bubble","id":"n6","cell":{"x":18,"y":16,"w":28,"h":12},"children":[{"type":"text","id":"n7","text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.scene.bubble"}]}}]}]},{"type":"card","id":"n8","props":{"color":"sky","padding":"s"},"on":{"click":{"f":"water","args":null}},"cell":{"x":20,"y":34,"w":26,"h":12},"children":[{"type":"text","id":"n9","props":{"role":"label"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.scene.plant"},{"t":"obj","props":[{"k":"count","v":{"t":"id","n":"watered"}}]}]}}]}]},{"type":"button","id":"n10","props":{"size":"small","tone":"soft"},"on":{"click":{"f":"wave","args":null}},"cell":{"x":32,"y":2,"w":14,"h":7},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.scene.wave"}]}}]},{"type":"button","id":"n11","props":{"size":"small","tone":"ghost"},"on":{"click":{"f":"wave","args":null}},"cell":{"x":2,"y":48,"w":4,"h":4},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.scene.tiny"}]}}]}]}}],
  setup(__api, __props) {
    const { useState, computed, watch, room, t, fmt } = __api;
    // A canvas sample: square cells, a bubble whose text grows downward at large
    // text sizes, a tappable card, and one deliberately too-small control.
    const watered = useState('watered', 0)
    const waves = useState('waves', 0)

    function water() {
      watered.value++
    }

    function wave() {
      waves.value++
    }
    return { watered, waves, water, wave };
  },
};
