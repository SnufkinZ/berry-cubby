// Generated from app/src/dev/rooms/reminders.room by app/scripts/compile-rooms.mjs; do not edit.
// @ts-nocheck
/* eslint-disable */
export const room = {
  id: "reminders",
  pages: [{"name":"main","tree":{"type":"stack","id":"n1","props":{"gap":"m","padding":"m"},"children":[{"type":"text","id":"n2","props":{"role":"title"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.remind.title"}]}}]},{"type":"text","id":"n3","props":{"role":"caption","color":"muted"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.remind.left"},{"t":"obj","props":[{"k":"count","v":{"t":"id","n":"left"}}]}]}}]},{"type":"list","id":"n4","props":{"gap":"s"},"children":[{"type":"card","id":"n5","for":{"each":"item","in":{"t":"id","n":"items"},"key":{"t":"mem","o":{"t":"id","n":"item"},"p":{"t":"lit","v":"id"}}},"props":{"padding":"s"},"children":[{"type":"checkbox","id":"n6","bind":{"label":{"t":"mem","o":{"t":"id","n":"item"},"p":{"t":"lit","v":"name"}},"checked":{"t":"mem","o":{"t":"id","n":"item"},"p":{"t":"lit","v":"done"}}},"on":{"change":{"f":"toggle","args":[{"t":"mem","o":{"t":"id","n":"item"},"p":{"t":"lit","v":"id"}},{"t":"id","n":"$event"}]}}}]}]},{"type":"input","id":"n7","bind":{"label":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.remind.new_label"}]},"placeholder":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.remind.placeholder"}]}},"model":{"t":"id","n":"draft"},"on":{"submit":{"f":"add","args":null}}},{"type":"button","id":"n8","props":{"tone":"primary"},"bind":{"disabled":{"t":"un","op":"!","a":{"t":"id","n":"canAdd"}}},"on":{"click":{"f":"add","args":null}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.remind.add"}]}}]},{"type":"switch","id":"n9","bind":{"label":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.remind.evening"}]},"on":{"t":"id","n":"evening"}},"on":{"change":{"f":"setEvening","args":null}}}]}}],
  setup(__api, __props) {
    const { useState, computed, watch, room, t, fmt } = __api;
    const items = useState('items', [
      { id: 'listen', name: t('rooms.remind.seed_listen'), done: false },
      { id: 'speak', name: t('rooms.remind.seed_speak'), done: false },
      { id: 'words', name: t('rooms.remind.seed_words'), done: true },
    ])
    const draft = useState('draft', '')
    const evening = useState('evening', true)
    const nextId = useState('nextId', 1)

    const left = computed(() => items.value.filter((i) => !i.done).length)
    const canAdd = computed(() => draft.value.trim().length > 0)

    function toggle(id, done) {
      items.value = items.value.map((i) => (i.id === id ? { ...i, done } : i))
    }

    function add() {
      const name = draft.value.trim()
      if (!name) return
      items.value = [...items.value, { id: `new${nextId.value}`, name, done: false }]
      nextId.value++
      draft.value = ''
    }

    function setEvening(on) {
      evening.value = on
    }
    return { items, draft, evening, nextId, left, canAdd, toggle, add, setEvening };
  },
};
