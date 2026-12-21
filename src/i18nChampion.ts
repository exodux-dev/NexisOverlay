// Champions page translations ([Spanish, Portuguese (BR)]), merged into i18n.ts's DICT: the header,
// section and mode tabs, Build types, the augment grid and the counter tables.
// English text is the key; champion / item / augment names stay in English.
export const DICT_CHAMPION: Record<string, [string, string]> = {
  // Header and tabs
  "Champion sections": ["Secciones del campeón", "Seções do campeão"],
  "Champion page mode": ["Modo de la página del campeón", "Modo da página do campeão"],
  "{name} champion page": ["Página de {name}", "Página de {name}"],
  "No stats for this mode yet": ["Aún no hay estadísticas para este modo", "Ainda não há estatísticas para este modo"],
  "Search a champion for its build, augments, counters and guide.": [
    "Busca un campeón para ver su build, aumentos, counters y guía.",
    "Busque um campeão para ver a build, os aumentos, os counters e o guia.",
  ],
  Counters: ["Counters", "Counters"],

  // Build
  "Build types": ["Tipos de build", "Tipos de build"],

  // Augments
  "Ranked for {name} in {mode}, best tier first. Hover an augment for its details.": [
    "Clasificados para {name} en {mode}, del mejor tier al peor. Pasa el ratón por un aumento para ver sus detalles.",
    "Classificados para {name} em {mode}, do melhor tier ao pior. Passe o mouse sobre um aumento para ver os detalhes.",
  ],
  "Augment picker": ["Selector de aumentos", "Seletor de aumentos"],
  "{n} augments": ["{n} aumentos", "{n} aumentos"],

  // Counters
  "Strong against": ["Fuerte contra", "Forte contra"],
  "Weak against": ["Débil contra", "Fraco contra"],
  "None listed for this patch.": ["Ninguno en este parche.", "Nenhum neste patch."],
  "Win rate in this matchup minus the champion's overall win rate, in points": [
    "Tasa de victoria en este enfrentamiento menos la tasa de victoria general del campeón, en puntos",
    "Taxa de vitória neste confronto menos a taxa de vitória geral do campeão, em pontos",
  ],
  "vs avg": ["vs media", "vs média"],
  "Lane matchups for this role": ["Enfrentamientos de línea en este rol", "Confrontos de rota nesta função"],
  "After the core": ["Después del núcleo", "Depois do núcleo"],
};
