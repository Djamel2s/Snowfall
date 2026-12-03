/* Kit de maquettes Snowfall : moteur. Lit le HTML écrit par le modèle (bloc
   <script type="application/json" id="sf-source">), le NETTOIE (aucun script,
   aucun attribut on…, aucun lien javascript:), le place dans un appareil
   (mobile ou ordinateur), puis donne vie aux attributs du kit :
     data-screen / data-go / data-back   écrans et navigation
     data-open / data-close              fenêtres (modal, sheet)
     data-tab / data-panel               onglets
     data-toggle, .switch                interrupteurs et filtres
     data-toast                          message éphémère
     data-icon                           icônes dessinées ici (aucun chargement)
   Seul ce script s'exécute : celui du modèle est retiré avant affichage. */
(function () {
  "use strict";

  var ICONS = {
    home: "M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10",
    search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
    user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5",
    users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c1-3 3.5-4.5 6.5-4.5s5.5 1.5 6.5 4.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 15.5c2 .6 3.2 2 3.8 4.5",
    settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2.2.3-1.3-1.3L16.8 5l-3-1-1 2h-1.6l-1-2-3 1 .3 2.2L7 8.5 4.8 8.2l-1 3 2 1v1.6l-2 1 1 3 2.2-.3 1.3 1.3-.3 2.2 3 1 1-2h1.6l1 2 3-1-.3-2.2 1.3-1.3 2.2.3 1-3-2-1z",
    bell: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0",
    plus: "M12 5v14M5 12h14",
    check: "M5 12.5 10 17 19 7",
    x: "M6 6l12 12M18 6 6 18",
    "chevron-right": "M9 5l7 7-7 7",
    "chevron-left": "M15 5l-7 7 7 7",
    "chevron-down": "M5 9l7 7 7-7",
    "arrow-left": "M19 12H5M11 6l-6 6 6 6",
    "arrow-right": "M5 12h14M13 6l6 6-6 6",
    menu: "M4 6h16M4 12h16M4 18h16",
    heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
    star: "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8L3.5 9.7l5.9-.8z",
    calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
    chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
    mail: "M3 6h18v12H3zM3 7l9 6 9-6",
    phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z",
    lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
    cart: "M3 4h2.5l2.2 11h10.6l2-8H7M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
    file: "M7 3h7l5 5v13H7zM14 3v5h5",
    folder: "M3 6h6l2 2h10v11H3z",
    "map-pin": "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
    camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
    message: "M4 5h16v11H9l-5 4z",
    filter: "M4 5h16l-6 8v6l-4-2v-4z",
    edit: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
    trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
    logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
    upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
    download: "M12 4v12M7 11l5 5 5-5M4 20h16",
    clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
    eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.5",
    sparkles: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
    more: "M5 12h.01M12 12h.01M19 12h.01",
    "more-vertical": "M12 5h.01M12 12h.01M12 19h.01",
    share: "M12 15V3M7 8l5-5 5 5M5 12v8h14v-8",
    send: "M21 3 10 14M21 3l-7 18-4-7-7-4z",
    image: "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    bookmark: "M6 3h12v18l-6-4-6 4z",
    globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z",
    play: "M7 4v16l13-8z",
    pause: "M7 4h4v16H7zM13 4h4v16h-4z",
    video: "M3 6h12v12H3zM15 10l6-4v12l-6-4",
    music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
    mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
    smile: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01",
    "thumbs-up": "M7 10v10H4V10zM7 10l4-7a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7",
    tag: "M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01",
    gift: "M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7S10.5 3 8 3a2 2 0 0 0 0 4M12 7s1.5-4 4-4a2 2 0 0 1 0 4",
    "credit-card": "M3 6h18v12H3zM3 10h18M7 15h3",
    grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
    sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
    moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
    link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    refresh: "M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4",
    zap: "M13 2 4 14h7l-1 8 9-12h-7z",
    award: "M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM8.5 14 7 22l5-3 5 3-1.5-8",
    map: "M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14",
    home2: "M3 11 12 4l9 7",
    briefcase: "M3 7h18v13H3zM8 7V4h8v3M3 13h18",
    "shopping-bag": "M5 7h14l-1 14H6zM9 10V6a3 3 0 0 1 6 0v4",
    truck: "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
    shield: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z",
    help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01",
    alert: "M12 3 2 20h20zM12 10v4M12 17h.01",
  };
  // Noms voisins que les modèles emploient : même dessin (sinon un « ⋯ » devient une roue dentée).
  var ALIASES = {
    "more-horizontal": "more", dots: "more", ellipsis: "more", options: "more", comment: "message", chat: "message",
    "message-circle": "message", "share-2": "share", photo: "image", picture: "image", gallery: "image", like: "heart",
    notification: "bell", notifications: "bell", profile: "user", account: "user", gear: "settings", cog: "settings",
    "log-out": "logout", "arrow-back": "arrow-left", back: "arrow-left", close: "x", add: "plus", delete: "trash",
    pencil: "edit", location: "map-pin", pin: "map-pin", time: "clock", date: "calendar", stats: "chart", analytics: "chart",
    "bar-chart": "chart", dashboard: "grid", shop: "shopping-bag", bag: "shopping-bag", money: "credit-card", card: "credit-card",
    help: "help", question: "help", warning: "alert", "alert-triangle": "alert", favorite: "star", save: "bookmark", web: "globe",
  };
  var SVG = "http://www.w3.org/2000/svg";

  function icon(name) {
    var svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "sf-icon");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    var path = document.createElementNS(SVG, "path");
    path.setAttribute("d", ICONS[name] || ICONS[ALIASES[name]] || ICONS.info);
    svg.appendChild(path);
    return svg;
  }

  // ---- Nettoyage du HTML du modèle ---------------------------------------------------
  var DROP = "script,iframe,frame,frameset,object,embed,applet,link,meta,base,noscript,template,portal";
  // Une maquette ne charge rien : seule une image intégrée (data:image/…) est gardée.
  var RESOURCE_ATTRIBUTES = ["src", "srcset", "poster", "background", "xlink:href", "data"];

  function embeddedImage(value) {
    return /^data:image\/(png|jpe?g|gif|webp);/.test(String(value).replace(/[\u0000-\u0020]+/g, "").toLowerCase());
  }

  // Styles du modèle : ni @import, ni url() vers l'extérieur (une image distante pisterait).
  function cleanCss(text) {
    return String(text)
      .replace(/@import[^;]*;?/gi, "")
      .replace(/url\(\s*(['"]?)(?!data:image\/)[^)]*\)/gi, "none");
  }

  // Attribut style du modèle : seulement l'habillage (couleurs, graisse, alignement, variables
  // du kit). La mise en page (tailles, marges, positions, display) reste celle du kit : un
  // modèle qui la refait à la main produit un rendu bricolé, et « display:none » empêche
  // fenêtres et onglets de s'ouvrir.
  var KEPT_STYLE = /^(--[\w-]+|color|background|background-color|background-image|font-weight|font-style|text-align|text-transform|letter-spacing|opacity|border-color)$/;
  function inlineStyle(text) {
    return cleanCss(text)
      .split(";")
      .filter(function (declaration) {
        var property = declaration.split(":")[0].trim().toLowerCase();
        return property && KEPT_STYLE.test(property);
      })
      .join(";");
  }

  function sanitize(root) {
    var dropped = root.querySelectorAll(DROP);
    for (var i = 0; i < dropped.length; i++) dropped[i].remove();
    var all = root.querySelectorAll("*");
    for (var j = 0; j < all.length; j++) {
      var element = all[j];
      var attributes = Array.prototype.slice.call(element.attributes);
      for (var k = 0; k < attributes.length; k++) {
        var name = attributes[k].name.toLowerCase();
        var value = attributes[k].value;
        var drop =
          name.indexOf("on") === 0 ||
          name === "srcdoc" ||
          name === "action" ||
          name === "formaction" ||
          name === "ping" ||
          (RESOURCE_ATTRIBUTES.indexOf(name) !== -1 && !embeddedImage(value)) ||
          // Lien : seulement une ancre de la maquette (#ecran) ; une image SVG, seulement intégrée.
          (name === "href" && !/^#[\w-]*$/.test(value.trim()) && !(element.tagName.toLowerCase() === "image" && embeddedImage(value)));
        if (drop) element.removeAttribute(attributes[k].name);
        else if (name === "style") element.setAttribute("style", inlineStyle(value));
      }
      // Une animation SVG peut réécrire un lien (<set attributeName="href" to="javascript:…">).
      var tag = element.tagName.toLowerCase();
      if ((tag === "set" || tag === "animate") && /href/i.test(element.getAttribute("attributeName") || "")) element.remove();
    }
    return root;
  }

  // ---- Montage -------------------------------------------------------------------------
  // Donnée reçue : le HTML du modèle, ou { source, components } (bibliothèque de l'organisation).
  var source = "";
  var library = {};
  try {
    var payload = JSON.parse(document.getElementById("sf-source").textContent || '""');
    if (payload && typeof payload === "object") {
      source = typeof payload.source === "string" ? payload.source : "";
      if (payload.components && typeof payload.components === "object") library = payload.components;
    } else source = String(payload || "");
  } catch (error) {
    source = "";
  }
  var parsed = new DOMParser().parseFromString(String(source), "text/html");

  // Adresse de chaque élément du HTML du modèle (rang parmi ses frères, depuis <body>) : la page
  // retrouve le même élément dans le même texte pour le modifier ou l'enregistrer comme composant.
  (function stamp(element, path) {
    for (var i = 0; i < element.children.length; i++) {
      var child = element.children[i];
      var address = path ? path + "." + i : String(i);
      child.setAttribute("data-sf-path", address);
      stamp(child, address);
    }
  })(parsed.body, "");

  // Composants de l'organisation : <div data-component="Nom"></div> reçoit le HTML enregistré
  // (un seul niveau, nettoyé comme le reste). L'instance garde son adresse : c'est elle qu'on choisit.
  var instances = parsed.body.querySelectorAll("[data-component]");
  for (var c = 0; c < instances.length; c++) {
    var wantedName = instances[c].getAttribute("data-component");
    var saved = Object.prototype.hasOwnProperty.call(library, wantedName) ? library[wantedName] : null;
    instances[c].classList.add("sf-instance");
    if (typeof saved !== "string") {
      instances[c].classList.add("sf-missing");
      instances[c].textContent = wantedName;
      continue;
    }
    // Document sans fenêtre (DOMParser) : rien ne s'exécute pendant l'analyse.
    var holder = parsed.createElement("div");
    holder.innerHTML = saved;
    instances[c].textContent = "";
    while (holder.firstChild) instances[c].appendChild(holder.firstChild);
  }
  sanitize(parsed.documentElement);

  // Balise inventée par le modèle (<list>, <item>, <card>…) : devient la brique du kit du même
  // nom, au lieu d'un élément inconnu sans mise en page.
  var KIT_TAGS = /^(list|item|card|sidebar|topbar|tabbar|stack|row|grid|stat|chip|badge|avatar|hero|field|thread|bubble|composer|actions|gallery|logo|overlay|content|layout|screen|tabs|empty)$/;
  var invented = parsed.body.querySelectorAll("*");
  for (var v = 0; v < invented.length; v++) {
    var odd = invented[v];
    var kind = odd.tagName.toLowerCase();
    if (!KIT_TAGS.test(kind)) continue;
    var brick = parsed.createElement(kind === "chip" || kind === "badge" || kind === "avatar" ? "span" : "div");
    for (var a = 0; a < odd.attributes.length; a++) brick.setAttribute(odd.attributes[a].name, odd.attributes[a].value);
    brick.classList.add(kind);
    while (odd.firstChild) brick.appendChild(odd.firstChild);
    odd.replaceWith(brick);
  }

  var styles = parsed.querySelectorAll("style");
  for (var s = 0; s < styles.length; s++) {
    var style = document.createElement("style");
    style.textContent = cleanCss(styles[s].textContent);
    document.head.appendChild(style);
  }
  for (var r = 0; r < styles.length; r++) styles[r].remove();

  var app = parsed.body.querySelector(".app");
  if (!app) {
    app = parsed.createElement("div");
    app.className = "app";
    while (parsed.body.firstChild) app.appendChild(parsed.body.firstChild);
  }
  app = document.importNode(app, true);

  var accent = app.getAttribute("data-accent");
  if (accent && /^#[0-9a-f]{6}$/i.test(accent)) {
    document.documentElement.style.setProperty("--accent", accent);
    var value = parseInt(accent.slice(1), 16);
    var light = 0.299 * ((value >> 16) & 255) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255) > 165;
    document.documentElement.style.setProperty("--accent-ink", light ? "#111827" : "#ffffff");
  }

  // Système de design : celui que le modèle a choisi, changeable depuis la barre d'outils.
  var SYSTEMS = [["snowfall", "Snowfall"], ["material", "Material 3"], ["ios", "iOS"], ["fluent", "Fluent 2"], ["dsfr", "DSFR"]];
  var system = app.getAttribute("data-system");
  if (!SYSTEMS.some(function (entry) { return entry[0] === system; })) system = "snowfall";
  document.documentElement.setAttribute("data-system", system);

  var stage = document.createElement("div");
  stage.className = "sf-stage";
  var device = document.createElement("div");
  device.className = "sf-device";
  var wanted = app.getAttribute("data-device");
  device.setAttribute("data-device", wanted === "desktop" || wanted === "mobile" ? wanted : app.querySelector(".sidebar") ? "desktop" : "mobile");
  // Miniature (carte du chat) : l'appareil seul, sans barre d'outils, rien de cliquable.
  var thumb = document.documentElement.getAttribute("data-sf-mode") === "thumb";
  if (thumb) document.documentElement.classList.add("sf-thumb");
  // Écran de l'appareil : barre d'état et encoche (téléphone), contenu, barre d'accueil.
  var screenBox = document.createElement("div");
  screenBox.className = "sf-screen";
  var status = document.createElement("div");
  status.className = "sf-status";
  status.setAttribute("aria-hidden", "true");
  var clock = document.createElement("span");
  clock.textContent = "9:41";
  var indicators = document.createElementNS(SVG, "svg");
  indicators.setAttribute("viewBox", "0 0 68 12");
  indicators.setAttribute("class", "sf-indicators");
  indicators.setAttribute("fill", "currentColor");
  // Réseau (4 barres), wifi, batterie : dessinés ici, rien n'est chargé.
  indicators.innerHTML =
    '<rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="6" width="3" height="6" rx="1"/><rect x="10" y="3.5" width="3" height="8.5" rx="1"/><rect x="15" y="1" width="3" height="11" rx="1"/>' +
    '<path d="M29 11.5l2-2.3a3 3 0 0 0-4 0zM24.6 6.9l1.5 1.6a4.4 4.4 0 0 1 5.8 0l1.5-1.6a6.6 6.6 0 0 0-8.8 0zM22.2 4.3l1.5 1.6a8 8 0 0 1 10.6 0l1.5-1.6a10.2 10.2 0 0 0-13.6 0z"/>' +
    '<rect x="42" y="1" width="22" height="10.5" rx="3" fill="none" stroke="currentColor" opacity=".4"/><rect x="44" y="3" width="16" height="6.5" rx="1.5"/><path d="M65.5 4.5v3.5a1.8 1.8 0 0 0 0-3.5z" opacity=".4"/>';
  status.appendChild(clock);
  status.appendChild(indicators);
  var island = document.createElement("div");
  island.className = "sf-island";
  island.setAttribute("aria-hidden", "true");
  var homeBar = document.createElement("div");
  homeBar.className = "sf-home";
  homeBar.setAttribute("aria-hidden", "true");
  var viewport = document.createElement("div");
  viewport.className = "sf-viewport";
  viewport.appendChild(app);
  screenBox.appendChild(status);
  screenBox.appendChild(island);
  screenBox.appendChild(viewport);
  screenBox.appendChild(homeBar);
  device.appendChild(screenBox);
  stage.appendChild(device);
  document.body.appendChild(stage);

  var holders = app.querySelectorAll("[data-icon]");
  for (var h = 0; h < holders.length; h++) {
    var holder = holders[h];
    var name = holder.getAttribute("data-icon");
    if (holder.tagName.toLowerCase() === "i" || !holder.childNodes.length) holder.replaceWith(icon(name));
    else holder.insertBefore(icon(name), holder.firstChild);
  }

  // ---- Avatars et images -------------------------------------------------------------
  // Une couleur stable par nom : la même personne garde sa couleur d'un écran à l'autre.
  var PALETTE = [["#ede9fe", "#6d28d9"], ["#dbeafe", "#1d4ed8"], ["#dcfce7", "#15803d"], ["#fef3c7", "#b45309"], ["#fee2e2", "#b91c1c"], ["#e0f2fe", "#0369a1"], ["#fce7f3", "#be185d"], ["#f3e8ff", "#7e22ce"]];
  function hash(text) {
    var value = 0;
    for (var i = 0; i < text.length; i++) value = (value * 31 + text.charCodeAt(i)) >>> 0;
    return value;
  }
  function initials(name) {
    var words = name.replace(/[^\p{L}\s'-]/gu, " ").split(/\s+/).filter(Boolean);
    return ((words[0] || "").charAt(0) + (words.length > 1 ? words[1].charAt(0) : "")).toUpperCase();
  }
  // Nom d'un avatar vide : data-name, sinon le texte qui l'accompagne (la personne à côté).
  function nameNear(avatar) {
    var own = avatar.getAttribute("data-name") || avatar.getAttribute("title") || avatar.getAttribute("aria-label");
    if (own) return own;
    for (var node = avatar.parentElement, depth = 0; node && depth < 2; node = node.parentElement, depth++) {
      var texts = [];
      var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) if (!avatar.contains(walker.currentNode) && walker.currentNode.textContent.trim()) texts.push(walker.currentNode.textContent.trim());
      if (texts.length) return texts[0].slice(0, 40);
    }
    return "";
  }
  var avatars = app.querySelectorAll(".avatar");
  for (var a = 0; a < avatars.length; a++) {
    var avatar = avatars[a];
    var label = nameNear(avatar);
    if (!avatar.childNodes.length || !avatar.textContent.trim()) {
      if (avatar.querySelector("img, svg")) continue;
      var letters = label ? initials(label) : "";
      if (letters) avatar.textContent = letters;
      else avatar.appendChild(icon("user"));
    }
    if (!avatar.getAttribute("style")) {
      var colors = PALETTE[hash(label || avatar.textContent) % PALETTE.length];
      avatar.style.setProperty("--avatar-bg", colors[0]);
      avatar.style.setProperty("--avatar-ink", colors[1]);
    }
  }
  // Image d'exemple : un dégradé propre à sa légende, et une icône d'image.
  var images = app.querySelectorAll(".img");
  for (var m = 0; m < images.length; m++) {
    var hue = hash(images[m].getAttribute("data-label") || String(m)) % 360;
    images[m].style.setProperty("--img-a", "hsl(" + hue + " 70% 88%)");
    images[m].style.setProperty("--img-b", "hsl(" + ((hue + 40) % 360) + " 65% 76%)");
    if (!images[m].querySelector(".sf-icon")) images[m].insertBefore(icon("image"), images[m].firstChild);
  }

  // ---- Écrans ------------------------------------------------------------------------
  var screens = Array.prototype.slice.call(app.querySelectorAll("[data-screen]"));
  if (!screens.length) {
    var only = document.createElement("section");
    only.className = "screen";
    only.setAttribute("data-screen", "accueil");
    while (app.firstChild) only.appendChild(app.firstChild);
    app.appendChild(only);
    screens = [only];
  }
  var history = [];
  var current = null;
  var select = null;

  function titleOf(screen) {
    var heading = screen.querySelector("h1, .title");
    return screen.getAttribute("data-title") || (heading && heading.textContent.trim()) || screen.getAttribute("data-screen");
  }

  // Couleur claire ? « rgb(255, 255, 255) » comme « color(srgb 1 1 1 / 0.9) » (color-mix).
  function isLight(color) {
    var values = (color.match(/-?\d*\.?\d+/g) || []).map(Number);
    if (values.length < 3) return true;
    var scale = /^color\(/.test(color) ? 255 : 1;
    return 0.299 * values[0] * scale + 0.587 * values[1] * scale + 0.114 * values[2] * scale > 150;
  }

  // La barre d'état prend la couleur du haut de l'écran (comme sur un vrai téléphone).
  function paintStatus() {
    if (!current) return;
    var top = current.querySelector(".topbar") || current;
    var color = getComputedStyle(top).backgroundColor;
    if (!color || color === "rgba(0, 0, 0, 0)" || color === "transparent") color = getComputedStyle(app).backgroundColor;
    status.style.background = color;
    status.style.color = isLight(color) ? "#111827" : "#ffffff";
  }

  function go(id, remember) {
    var target = null;
    for (var i = 0; i < screens.length; i++) if (screens[i].getAttribute("data-screen") === id) target = screens[i];
    if (!target || target === current) return;
    if (current && remember !== false) history.push(current.getAttribute("data-screen"));
    for (var j = 0; j < screens.length; j++) screens[j].classList.toggle("sf-active", screens[j] === target);
    current = target;
    viewport.scrollTop = 0;
    paintStatus();
    var links = app.querySelectorAll("[data-go]");
    for (var k = 0; k < links.length; k++) {
      // « active » écrit par le modèle sur un seul lien : c'est le kit qui suit l'écran courant.
      links[k].classList.remove("active");
      if (links[k].getAttribute("data-go") === id) links[k].setAttribute("aria-current", "page");
      else links[k].removeAttribute("aria-current");
    }
    if (select) select.value = id;
  }

  var start = app.querySelector("[data-screen][data-start]") || screens[0];
  go(start.getAttribute("data-screen"), false);

  // ---- Comportements -----------------------------------------------------------------
  function toast(text) {
    var old = viewport.parentNode.querySelector(".sf-toast");
    if (old) old.remove();
    var note = document.createElement("div");
    note.className = "sf-toast";
    note.setAttribute("role", "status");
    note.textContent = text;
    screenBox.appendChild(note);
    setTimeout(function () { note.remove(); }, 2200);
  }

  function openWindow(id) {
    var target = app.querySelector("#" + CSS.escape(id));
    if (target) target.classList.add("sf-open");
  }

  app.addEventListener("click", function (event) {
    var target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    var opened = target.closest(".modal.sf-open, .sheet.sf-open");
    if (opened && target === opened) return opened.classList.remove("sf-open");
    var closer = target.closest("[data-close]");
    if (closer) {
      var parent = closer.closest(".modal, .sheet");
      if (parent) parent.classList.remove("sf-open");
    }
    var tab = target.closest("[data-tab]");
    if (tab) {
      var group = tab.closest(".tabs");
      var scope = (group && group.parentElement) || app;
      var tabs = group ? group.querySelectorAll("[data-tab]") : [tab];
      for (var i = 0; i < tabs.length; i++) tabs[i].setAttribute("aria-selected", tabs[i] === tab ? "true" : "false");
      var panels = scope.querySelectorAll("[data-panel]");
      for (var j = 0; j < panels.length; j++) panels[j].hidden = panels[j].getAttribute("data-panel") !== tab.getAttribute("data-tab");
    }
    var toggle = target.closest(".switch, [data-toggle]");
    if (toggle) {
      var attribute = toggle.classList.contains("switch") ? "aria-checked" : "aria-pressed";
      toggle.setAttribute(attribute, toggle.getAttribute(attribute) === "true" ? "false" : "true");
    }
    var opener = target.closest("[data-open]");
    if (opener) openWindow(opener.getAttribute("data-open"));
    var message = target.closest("[data-toast]");
    if (message) toast(message.getAttribute("data-toast"));
    if (target.closest("[data-back]")) go(history.pop() || screens[0].getAttribute("data-screen"), false);
    var link = target.closest("[data-go]");
    if (link && link.tagName.toLowerCase() !== "form") go(link.getAttribute("data-go"));
    // Un lien de maquette ne quitte jamais la maquette.
    var anchor = target.closest("a");
    if (anchor) {
      event.preventDefault();
      var hash = (anchor.getAttribute("href") || "").replace(/^#/, "");
      if (hash && !link) go(hash);
    }
  });

  app.addEventListener("submit", function (event) {
    event.preventDefault();
    var form = event.target;
    if (form.getAttribute("data-toast")) toast(form.getAttribute("data-toast"));
    if (form.getAttribute("data-go")) go(form.getAttribute("data-go"));
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape") return;
    var opened = app.querySelectorAll(".sf-open");
    for (var i = 0; i < opened.length; i++) opened[i].classList.remove("sf-open");
  });

  // ---- Barre d'outils : écran affiché, appareil ---------------------------------------
  var toolbar = document.createElement("div");
  if (thumb) toolbar.hidden = true;
  toolbar.className = "sf-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Maquette");
  if (screens.length > 1) {
    select = document.createElement("select");
    select.setAttribute("aria-label", "Écran");
    for (var o = 0; o < screens.length; o++) {
      var option = document.createElement("option");
      option.value = screens[o].getAttribute("data-screen");
      option.textContent = titleOf(screens[o]);
      select.appendChild(option);
    }
    select.value = current.getAttribute("data-screen");
    select.addEventListener("change", function () { go(select.value); });
    toolbar.appendChild(select);
  }
  [["mobile", "Mobile"], ["desktop", "Ordinateur"]].forEach(function (choice) {
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = choice[1];
    button.setAttribute("data-device", choice[0]);
    button.setAttribute("aria-pressed", device.getAttribute("data-device") === choice[0] ? "true" : "false");
    button.addEventListener("click", function () {
      device.setAttribute("data-device", choice[0]);
      var buttons = toolbar.querySelectorAll("button[data-device]");
      for (var b = 0; b < buttons.length; b++) buttons[b].setAttribute("aria-pressed", buttons[b] === button ? "true" : "false");
      if (map) showMap(true);
    });
    toolbar.appendChild(button);
  });
  var styles = document.createElement("select");
  styles.className = "sf-system";
  styles.setAttribute("aria-label", "Style");
  SYSTEMS.forEach(function (entry) {
    var option = document.createElement("option");
    option.value = entry[0];
    option.textContent = entry[1];
    styles.appendChild(option);
  });
  styles.value = system;
  styles.addEventListener("change", function () {
    document.documentElement.setAttribute("data-system", styles.value);
    paintStatus();
  });
  toolbar.appendChild(styles);
  var plan = document.createElement("button");
  plan.type = "button";
  plan.className = "sf-plan";
  plan.textContent = "Plan";
  plan.setAttribute("aria-pressed", "false");
  plan.addEventListener("click", function () { showMap(plan.getAttribute("aria-pressed") !== "true"); });
  if (screens.length > 1) toolbar.appendChild(plan);
  document.body.appendChild(toolbar);

  // ---- Vue d'ensemble : tous les écrans côte à côte, reliés par leurs liens ---------
  var map = null;
  function linksOf(screen) {
    // Navigation commune (barre du bas, barre latérale) exclue : elle relierait tout à tout.
    var targets = [];
    var found = screen.querySelectorAll("[data-go]");
    for (var i = 0; i < found.length; i++) {
      if (found[i].closest(".tabbar, .sidebar, nav")) continue;
      var id = found[i].getAttribute("data-go");
      if (id && id !== screen.getAttribute("data-screen") && targets.indexOf(id) === -1) targets.push(id);
    }
    return targets;
  }
  function showMap(open) {
    plan.setAttribute("aria-pressed", open ? "true" : "false");
    document.documentElement.classList.toggle("sf-mapping", open);
    if (map) map.remove();
    map = null;
    if (!open) return;
    map = document.createElement("div");
    map.className = "sf-map";
    var row = document.createElement("div");
    row.className = "sf-map-row";
    var mobile = device.getAttribute("data-device") === "mobile";
    var width = mobile ? 390 : 1200;
    var height = mobile ? 800 : 760;
    var scale = mobile ? 0.4 : 0.19;
    var tiles = {};
    screens.forEach(function (screen) {
      var id = screen.getAttribute("data-screen");
      var tile = document.createElement("button");
      tile.type = "button";
      tile.className = "sf-map-tile";
      tile.setAttribute("data-target", id);
      var frame = document.createElement("div");
      frame.className = "sf-map-frame";
      frame.style.width = width * scale + "px";
      frame.style.height = height * scale + "px";
      var inner = document.createElement("div");
      inner.className = "sf-viewport sf-map-screen";
      inner.style.width = width + "px";
      inner.style.height = height + "px";
      inner.style.transform = "scale(" + scale + ")";
      // Copie inerte de l'application, cet écran affiché ; sans identifiants (pas de doublons).
      var copy = app.cloneNode(true);
      var copies = copy.querySelectorAll("[data-screen]");
      for (var i = 0; i < copies.length; i++) copies[i].classList.toggle("sf-active", copies[i].getAttribute("data-screen") === id);
      var named = copy.querySelectorAll("[id], .sf-open");
      for (var j = 0; j < named.length; j++) { named[j].removeAttribute("id"); named[j].classList.remove("sf-open"); }
      inner.appendChild(copy);
      frame.appendChild(inner);
      var label = document.createElement("span");
      label.textContent = titleOf(screen);
      tile.appendChild(frame);
      tile.appendChild(label);
      tile.addEventListener("click", function () { showMap(false); go(id); });
      row.appendChild(tile);
      tiles[id] = tile;
    });
    var lines = document.createElementNS(SVG, "svg");
    lines.setAttribute("class", "sf-map-links");
    lines.setAttribute("aria-hidden", "true");
    lines.innerHTML = '<defs><marker id="sf-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="currentColor"/></marker></defs>';
    map.appendChild(row);
    map.appendChild(lines);
    document.body.appendChild(map);
    // Liens : un arc sous la rangée, de l'écran de départ vers l'écran d'arrivée.
    var box = row.getBoundingClientRect();
    var bottom = 0;
    for (var key in tiles) bottom = Math.max(bottom, tiles[key].getBoundingClientRect().bottom - box.top);
    var count = 0;
    screens.forEach(function (screen) {
      var from = tiles[screen.getAttribute("data-screen")].getBoundingClientRect();
      linksOf(screen).forEach(function (id, index) {
        if (!tiles[id]) return;
        var to = tiles[id].getBoundingClientRect();
        var x1 = from.left + from.width / 2 + (index - 1) * 8 - box.left;
        var x2 = to.left + to.width / 2 - box.left;
        var depth = 26 + Math.abs(x2 - x1) * 0.18;
        var path = document.createElementNS(SVG, "path");
        path.setAttribute("d", "M" + x1 + " " + bottom + " C" + x1 + " " + (bottom + depth) + " " + x2 + " " + (bottom + depth) + " " + x2 + " " + (bottom + 4));
        path.setAttribute("marker-end", "url(#sf-arrow)");
        lines.appendChild(path);
        count++;
      });
    });
    lines.setAttribute("width", String(row.scrollWidth));
    lines.setAttribute("height", String(bottom + 120));
    lines.style.left = box.left - map.getBoundingClientRect().left + map.scrollLeft + "px";
    lines.style.top = box.top - map.getBoundingClientRect().top + "px";
    map.setAttribute("data-links", String(count));
  }

  // ---- Choix d'un élément (demandé par la page qui affiche la maquette) ---------------
  // La page envoie { type: "sf-pick", on } ; un clic désigne l'élément du modèle le plus
  // proche (adresse data-sf-path) au lieu d'agir, et son adresse est renvoyée à la page.
  var picking = false;
  var hovered = null;
  function describe(element) {
    var kind = (element.className && typeof element.className === "string" ? element.className.split(/\s+/).filter(function (name) { return name && name.indexOf("sf-") !== 0; })[0] : "") || element.tagName.toLowerCase();
    var text = (element.textContent || "").replace(/\s+/g, " ").trim().slice(0, 48);
    return text ? kind + " · " + text : kind;
  }
  function pickable(target) {
    var element = target instanceof Element ? target.closest("[data-sf-path]") : null;
    return element && app.contains(element) && element !== app ? element : null;
  }
  function setPicking(on) {
    picking = Boolean(on);
    document.documentElement.classList.toggle("sf-picking", picking);
    if (!picking && hovered) { hovered.classList.remove("sf-hover"); hovered = null; }
  }
  document.addEventListener("mouseover", function (event) {
    if (!picking) return;
    var element = pickable(event.target);
    if (hovered && hovered !== element) hovered.classList.remove("sf-hover");
    hovered = element;
    if (element) element.classList.add("sf-hover");
  });
  document.addEventListener("click", function (event) {
    if (!picking) return;
    var element = pickable(event.target);
    if (!element) return;
    event.preventDefault();
    event.stopPropagation();
    var chosen = app.querySelectorAll(".sf-picked");
    for (var i = 0; i < chosen.length; i++) chosen[i].classList.remove("sf-picked");
    element.classList.add("sf-picked");
    window.parent.postMessage({ type: "sf-picked", path: element.getAttribute("data-sf-path"), label: describe(element) }, "*");
  }, true);
  window.addEventListener("message", function (event) {
    if (window.parent === window || event.source !== window.parent || !event.data) return;
    if (event.data.type === "sf-pick") setPicking(event.data.on);
    if (event.data.type === "sf-unpick") {
      var chosen = app.querySelectorAll(".sf-picked");
      for (var i = 0; i < chosen.length; i++) chosen[i].classList.remove("sf-picked");
    }
  });

  // Ordinateur : la fenêtre simulée garde sa vraie largeur et se réduit à l'échelle
  // (miniature fidèle) ; sa hauteur remplit l'espace disponible.
  function fit() {
    if (device.getAttribute("data-device") !== "desktop") {
      device.style.transform = device.style.height = device.style.marginBottom = "";
      return;
    }
    var scale = Math.min(1, (stage.clientWidth - (thumb ? 0 : 32)) / 1200);
    var height = thumb ? window.innerHeight / scale : Math.max(480, (window.innerHeight - 80) / scale);
    device.style.transform = "scale(" + scale + ")";
    device.style.height = height + "px";
    device.style.marginBottom = -(1 - scale) * height + "px";
  }
  window.addEventListener("resize", fit);
  toolbar.addEventListener("click", function () { setTimeout(fit, 0); });
  fit();
  document.documentElement.setAttribute("data-sf-ready", "true");
})();
