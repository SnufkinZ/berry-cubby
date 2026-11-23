// Generated from app/src/dev/rooms/flashcards.room by app/scripts/compile-rooms.mjs; do not edit.
// @ts-nocheck
/* eslint-disable */
export const room = {
  id: "flashcards",
  pages: [{"name":"main","tree":{"type":"stack","id":"n1","props":{"gap":"m","padding":"m"},"children":[{"type":"row","id":"n2","props":{"gap":"s"},"children":[{"type":"text","id":"n3","props":{"role":"title"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.title"}]}}]},{"type":"text","id":"n4","props":{"role":"caption","color":"muted"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.count"},{"t":"obj","props":[{"k":"done","v":{"t":"id","n":"done"}},{"k":"total","v":{"t":"id","n":"total"}}]}]}}]}]},{"type":"progress","id":"n5","bind":{"value":{"t":"id","n":"done"},"max":{"t":"id","n":"total"}}},{"type":"card","id":"card","if":{"t":"id","n":"current"},"props":{"color":"cream","radius":"l","padding":"l"},"on":{"click":{"f":"flip","args":null}},"children":[{"type":"text","id":"n6","props":{"role":"display","align":"center"},"text":[{"e":{"t":"cond","c":{"t":"id","n":"showBack"},"a":{"t":"mem","o":{"t":"id","n":"current"},"p":{"t":"lit","v":"back"}},"b":{"t":"mem","o":{"t":"id","n":"current"},"p":{"t":"lit","v":"front"}}}}]},{"type":"text","id":"n7","if":{"t":"un","op":"!","a":{"t":"id","n":"showBack"}},"props":{"role":"caption","color":"muted","align":"center"},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.tap"}]}}]}]},{"type":"row","id":"n8","if":{"t":"log","op":"&&","l":{"t":"id","n":"current"},"r":{"t":"id","n":"showBack"}},"props":{"gap":"s"},"children":[{"type":"button","id":"n9","props":{"tone":"soft"},"on":{"click":{"f":"answer","args":[{"t":"lit","v":false}]}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.forgot"}]}}]},{"type":"button","id":"n10","props":{"tone":"primary"},"on":{"click":{"f":"answer","args":[{"t":"lit","v":true}]}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.got"}]}}]}]},{"type":"stack","id":"n11","if":{"t":"un","op":"!","a":{"t":"id","n":"current"}},"props":{"align":"center","gap":"s"},"children":[{"type":"me","id":"n12","props":{"size":"s"}},{"type":"bubble","id":"n13","children":[{"type":"text","id":"n14","text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.finished"},{"t":"obj","props":[{"k":"count","v":{"t":"mem","o":{"t":"id","n":"again"},"p":{"t":"lit","v":"length"}}}]}]}}]}]},{"type":"button","id":"n15","on":{"click":{"f":"restart","args":null}},"text":[{"e":{"t":"call","f":"t","args":[{"t":"lit","v":"rooms.flash.again"}]}}]}]}]}}],
  setup(__api, __props) {
    const { useState, computed, watch, room, t, fmt } = __api;
    // Cards answered "Forgot" come back at the end of the round.
    const cards = useState('cards', [
      { front: 'serendipity', back: 'finding something good by chance' },
      { front: 'meticulous', back: 'very careful about small details' },
      { front: 'resilient', back: 'able to recover quickly' },
      { front: 'candid', back: 'honest and direct' },
    ])
    const queue = useState('queue', [0, 1, 2, 3])
    const again = useState('again', [])
    const showBack = useState('showBack', false)
    const round = useState('round', 4)

    const total = computed(() => round.value)
    const done = computed(() => round.value - queue.value.length)
    const current = computed(() => (queue.value.length ? cards.value[queue.value[0]] : null))

    function flip() {
      showBack.value = !showBack.value
    }

    function answer(remembered) {
      const [head, ...rest] = queue.value
      if (!remembered) again.value = [...again.value, head]
      queue.value = rest
      showBack.value = false
    }

    function restart() {
      queue.value = again.value.length ? again.value : cards.value.map((_, i) => i)
      round.value = queue.value.length
      again.value = []
      showBack.value = false
    }
    return { cards, queue, again, showBack, round, total, done, current, flip, answer, restart };
  },
};
