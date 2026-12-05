<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { playHeroFlow } from "./motion";

// One request in, two kinds of delivery out: the picture of what the service does.
const root = ref<SVGSVGElement>();
let stop: (() => void) | undefined;
onMounted(() => (stop = playHeroFlow(root.value!)));
onBeforeUnmount(() => stop?.());
</script>

<template>
  <svg ref="root" class="hero-flow" viewBox="0 0 480 300" role="img" aria-label="Your backend calls Notify Flow, which sends email over SMTP and Web Push to devices">
    <g class="wires" fill="none">
      <path pathLength="1" d="M128 150 H180" />
      <path pathLength="1" d="M300 140 H322 Q330 140 330 132 V88 Q330 80 338 80 H352" />
      <path pathLength="1" d="M300 160 H322 Q330 160 330 168 V212 Q330 220 338 220 H352" />
    </g>

    <g class="node">
      <rect x="8" y="122" width="120" height="56" rx="12" />
      <text x="68" y="146">Your backend</text>
      <text x="68" y="164" class="sub">POST /v1/…</text>
    </g>
    <g class="node core">
      <rect x="180" y="110" width="120" height="80" rx="14" />
      <text x="240" y="144">Notify Flow</text>
      <text x="240" y="162" class="sub">Cloudflare Worker</text>
    </g>
    <g class="node">
      <rect x="352" y="52" width="120" height="56" rx="12" />
      <text x="412" y="76">Email</text>
      <text x="412" y="94" class="sub">your SMTP server</text>
    </g>
    <g class="node">
      <rect x="352" y="192" width="120" height="56" rx="12" />
      <text x="412" y="216">Web Push</text>
      <text x="412" y="234" class="sub">user's devices</text>
    </g>

    <circle class="packet in" r="5" opacity="0" />
    <circle class="packet mail" r="5" opacity="0" />
    <circle class="packet push" r="5" opacity="0" />
  </svg>
</template>

<style scoped>
.hero-flow {
  width: 100%;
  max-width: 480px;
  height: auto;
  overflow: visible;
}
.wires path {
  stroke: var(--vp-c-brand-3);
  stroke-opacity: 0.5;
  stroke-width: 2;
  stroke-linecap: round;
}
.node rect {
  fill: var(--vp-c-bg-soft);
  stroke: var(--vp-c-divider);
  stroke-width: 1.5;
}
.node.core rect {
  fill: var(--vp-c-brand-soft);
  stroke: var(--vp-c-brand-1);
}
text {
  fill: var(--vp-c-text-1);
  font: 600 14px var(--vp-font-family-base);
  text-anchor: middle;
}
text.sub {
  fill: var(--vp-c-text-2);
  font: 500 11px var(--vp-font-family-mono);
}
.packet {
  fill: var(--nf-signal);
}
</style>
