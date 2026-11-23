// Generated from app/src/dev/rooms/scoreboard.room by app/scripts/compile-rooms.mjs; do not edit.
// @ts-nocheck
/* eslint-disable */
export const room = {
  id: "scoreboard",
  pages: [{"name":"main","tree":{"type":"stack","id":"n1","props":{"gap":"m","padding":"m"},"children":[{"type":"text","id":"n2","props":{"role":"title"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.score.title"}]}}]},{"type":"list","id":"n3","props":{"gap":"s"},"children":[{"type":"card","id":"n4","for":{"each":"p","in":{"t":"id","n":"ranked"},"key":{"t":"mem","o":{"t":"id","n":"p"},"p":{"t":"lit","v":"id"}}},"bind":{"color":{"t":"cond","c":{"t":"bin","op":"===","l":{"t":"mem","o":{"t":"id","n":"p"},"p":{"t":"lit","v":"id"}},"r":{"t":"id","n":"leader"}},"a":{"t":"lit","v":"honey"},"b":{"t":"lit","v":"cream"}}},"props":{"padding":"s"},"children":[{"type":"row","id":"n5","props":{"gap":"s"},"children":[{"type":"text","id":"n6","props":{"role":"headline"},"text":[{"e":{"t":"mem","o":{"t":"id","n":"p"},"p":{"t":"lit","v":"name"}}}]},{"type":"text","id":"n7","props":{"role":"title"},"text":[{"e":{"t":"mem","o":{"t":"id","n":"p"},"p":{"t":"lit","v":"score"}}}]},{"type":"button","id":"n8","props":{"size":"small","tone":"primary"},"on":{"click":{"f":"addPoint","args":[{"t":"mem","o":{"t":"id","n":"p"},"p":{"t":"lit","v":"id"}},{"t":"lit","v":1}]}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.score.plus"}]}}]},{"type":"button","id":"n9","props":{"size":"small","tone":"ghost"},"on":{"click":{"f":"addPoint","args":[{"t":"mem","o":{"t":"id","n":"p"},"p":{"t":"lit","v":"id"}},{"t":"un","op":"-","a":{"t":"lit","v":1}}]}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.score.minus"}]}}]}]}]}]},{"type":"input","id":"n10","bind":{"label":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.score.player_label"}]},"placeholder":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.score.player_placeholder"}]}},"model":{"t":"id","n":"name"},"on":{"submit":{"f":"addPlayer","args":null}}},{"type":"button","id":"n11","bind":{"disabled":{"t":"un","op":"!","a":{"t":"id","n":"canAdd"}}},"on":{"click":{"f":"addPlayer","args":null}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.score.add_player"}]}}]}]}}],
  setup(__api, __props) {
    const { useState, computed, watch, room, t, fmt } = __api;
    // Players reorder by score; each card keeps its identity (its key) as it moves.
    const players = useState('players', [
      { id: 'p1', name: 'Mia', score: 3 },
      { id: 'p2', name: 'Leo', score: 5 },
      { id: 'p3', name: 'Ana', score: 1 },
    ])
    const name = useState('name', '')
    const nextId = useState('nextId', 4)

    const ranked = computed(() => [...players.value].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)))
    const leader = computed(() => (ranked.value.length ? ranked.value[0].id : null))
    const canAdd = computed(() => name.value.trim().length > 0)

    function addPoint(id, delta) {
      players.value = players.value.map((p) => (p.id === id ? { ...p, score: Math.max(0, p.score + delta) } : p))
    }

    function addPlayer() {
      const n = name.value.trim()
      if (!n) return
      players.value = [...players.value, { id: `p${nextId.value}`, name: n, score: 0 }]
      nextId.value++
      name.value = ''
    }
    return { players, name, nextId, ranked, leader, canAdd, addPoint, addPlayer };
  },
};
