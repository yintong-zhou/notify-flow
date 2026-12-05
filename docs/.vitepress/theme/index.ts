import type { Theme } from "vitepress";
import { useRoute } from "vitepress";
import DefaultTheme from "vitepress/theme";
import { h, nextTick, onMounted, watch } from "vue";
import HeroFlow from "./HeroFlow.vue";
import { revealPage } from "./motion";
import "./style.css";

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { "home-hero-image": () => h(HeroFlow) }),
  setup() {
    const route = useRoute();
    onMounted(revealPage);
    watch(() => route.path, () => nextTick(revealPage));
  },
} satisfies Theme;
