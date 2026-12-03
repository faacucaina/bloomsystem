import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, collection, query, where,
  runTransaction, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Segunda instancia, solo para crear usuarios sin cerrar la sesión del jefe.
const appSec = initializeApp(firebaseConfig, "secundaria");
const authSec = getAuth(appSec);

const DOMINIO = "@bloom-remitos.app";
const $ = (id) => document.getElementById(id);

const vistaLogin = $("vista-login");
const vistaApp = $("vista-app");
const form = $("form-login");
const msg = $("mensaje");
const btn = $("btn-entrar");

const TITULOS = {
  jefe: "Panel del jefe",
  encargado: "Panel del encargado",
  empleado: "Panel del empleado"
};

// El motivo de anulación se guarda como "Categoría — detalle" (así no cambian las reglas de Firestore).
const MOTIVOS = ["Cantidad incorrecta", "Producto o detalle incorrecto", "Precio incorrecto",
  "Cliente o datos incorrectos", "Mercadería no enviada o devuelta", "Remito duplicado", "Otro"];
const SEP = " — ";

let sedes = {};        // { S1: "Urban", ... }
let sedeDirs = {};      // direcciones que vengan de Firestore (campo "direccion" de cada sede)

// Direcciones de respaldo, por ID de sede. Si la sede tiene el campo "direccion" en Firestore, se usa ese.
// Cambiá acá las direcciones si hace falta (la de S2 es de ejemplo).
const DIRECCIONES = {
  S1: "Ugarte 1245, M5505 Luján de Cuyo, Mendoza",                // Urban
  S2: "Av. Bandera de los Andes 2150, M5519 Guaymallén, Mendoza"  // Catador (dirección de ejemplo)
};
const direccionSede = (id) => sedeDirs[id] || DIRECCIONES[id] || "";
let perfilActual = null; // { uid, nombre, usuario, rol, sede }

function mostrarError(texto) {
  msg.textContent = texto;
  msg.hidden = !texto;
}
function estado(id, texto, esError) {
  const el = $(id);
  el.textContent = texto;
  el.hidden = !texto;
  el.className = esError ? "error" : "ok";
}
const plata = (n) => "$ " + Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
const redondear = (n) => Math.round(n * 100) / 100;
const hoy = () => {
  const d = new Date();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + mes + "-" + dia;
};
const fechaLinda = (iso) => iso.split("-").reverse().join("/");
const numeroLindo = (n) => String(n).padStart(6, "0");

let ultimoGuardado = null;

/* ---------- Imprimir / guardar como PDF ---------- */
const LOGO = new Image();
LOGO.src = "logo-bloom.png";
const MIN_FILAS = 20; // la hoja siempre se ve completa, como el remito en papel

async function imprimirRemito(r) {
  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const nombreSede = sedes[r.sede] || r.sede;
  const [dd, mm, aaaa] = fechaLinda(r.fecha).split("/");
  const h = $("hoja-remito");
  h.replaceChildren();

  // Encabezado: logo + local | letra R | N°, REMITO y fecha
  const logo = el("img", "h-logo");
  logo.src = LOGO.src;
  logo.alt = "Bloom";
  const marca = el("div");
  marca.append(el("div", "h-nombre", "Bloom"), el("div", "h-sede", nombreSede));
  const izq = el("div", "h-izq");
  izq.append(logo, marca);
  const datos = el("div");
  datos.append(el("div", "h-num", "N°: " + numeroLindo(r.numero)), el("div", "h-titulo", "REMITO"),
    el("div", null, "Fecha: " + dd + " / " + mm + " / " + aaaa));
  const cab = el("div", "h-cab");
  cab.append(izq, el("div", "h-letra", "R"), datos);

  // Datos del cliente (los campos en blanco se completan a mano)
  const campo = (rot, val, cls) => {
    const d = el("div", "h-campo" + (cls ? " " + cls : ""));
    d.append(el("span", "h-rot", rot + " "));
    if (val) d.append(document.createTextNode(val));
    return d;
  };
  const cli = el("div", "h-cli");
  if (r.destino) { // traslado: sede de destino y su dirección, sin "Señor/es"
    cli.append(campo("Destino:", sedes[r.destino] || r.destino, "ancho"),
      campo("Domicilio:", direccionSede(r.destino), "ancho"));
  } else {
    cli.append(campo("Señor/es:", r.cliente, "ancho"), campo("Domicilio:"), campo("Tel.:"),
      campo("Localidad:"), campo("C.U.I.T. N°:"));
  }

  // Tabla con renglones vacíos hasta completar la hoja
  const tabla = el("table", "h-tabla");
  const trh = el("tr");
  [["CANT.", "h-c"], ["DETALLE", ""], ["PRECIO", "h-der"], ["IMPORTE", "h-der"]]
    .forEach(([t, c]) => trh.appendChild(el("th", c, t)));
  const thead = el("thead");
  thead.appendChild(trh);
  const tbody = el("tbody");
  const fila = (a, b, c, d) => {
    const tr = el("tr");
    tr.append(el("td", "h-c", a), el("td", null, b), el("td", "h-der", c), el("td", "h-der", d));
    tbody.appendChild(tr);
  };
  for (const i of r.items) fila(String(i.cantidad), i.detalle, plata(i.precio), plata(i.importe));
  for (let k = r.items.length; k < MIN_FILAS; k++) fila("", "", "", "");
  tabla.append(thead, tbody);
  const caja = el("div", "h-caja");
  caja.appendChild(tabla);

  const total = el("div", "h-total");
  total.appendChild(el("span", null, "TOTAL " + plata(r.total)));
  const firmas = el("div", "h-firmas");
  firmas.append(el("div", "h-firma", "Recibí conforme"), el("div", "h-firma", "Aclaración"));
  const pie = el("div", "h-pie", "Cargado por " + r.creadoPorNombre + " · Documento no válido como factura");

  h.append(cab, cli, caja, total, firmas, pie);
  if (r.anulado) h.insertBefore(el("div", "h-anulado", "ANULADO — " + (r.motivo || "")), cab);

  const tituloViejo = document.title;
  document.title = "Remito " + nombreSede + " " + numeroLindo(r.numero);
  window.addEventListener("afterprint", () => { document.title = tituloViejo; }, { once: true });
  try { await LOGO.decode(); } catch (_) { /* si no carga el logo, imprime igual */ }
  window.print();
}

$("btn-imprimir-ultimo").addEventListener("click", () => {
  if (ultimoGuardado) imprimirRemito(ultimoGuardado);
});

/* ---------- Login ---------- */
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  mostrarError("");
  const usuario = $("usuario").value.trim().toLowerCase();
  const pin = $("pin").value;

  const esCorreo = usuario.includes("@");
  if (!esCorreo && !/^[a-z0-9._-]+$/.test(usuario)) {
    return mostrarError("El usuario solo puede tener letras, números, punto, guion y guion bajo.");
  }

  btn.disabled = true;
  btn.textContent = "Entrando...";
  try {
    await signInWithEmailAndPassword(auth, esCorreo ? usuario : usuario + DOMINIO, pin);
  } catch (err) {
    const credencial = ["auth/invalid-credential", "auth/user-not-found", "auth/wrong-password", "auth/invalid-email"];
    mostrarError(
      credencial.includes(err.code) ? "Usuario o PIN incorrecto." :
      err.code === "auth/too-many-requests" ? "Demasiados intentos. Esperá unos minutos y probá de nuevo." :
      "No se pudo entrar (" + err.code + ")."
    );
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar";
  }
});

$("btn-salir").addEventListener("click", () => signOut(auth));

/* ---------- Sedes ---------- */
async function cargarSedes() {
  const snap = await getDocs(collection(db, "sedes"));
  sedes = {};
  sedeDirs = {};
  const selects = [$("nuevo-sede"), $("remito-sede")];
  selects.forEach((s) => s.replaceChildren());
  snap.forEach((d) => {
    sedes[d.id] = d.data().nombre;
    sedeDirs[d.id] = d.data().direccion || "";
    selects.forEach((s) => {
      const op = document.createElement("option");
      op.value = d.id;
      op.textContent = d.data().nombre;
      s.appendChild(op);
    });
  });
  if (snap.empty) estado("estado-crear", "No se encontraron sedes en Firestore. Revisá la colección «sedes».", true);
}

/* ---------- Remitos: formulario ---------- */
function agregarLinea() {
  const tr = document.createElement("div");
  tr.className = "linea";

  const cant = document.createElement("input");
  cant.type = "number"; cant.min = "0"; cant.step = "any"; cant.placeholder = "Cant.";
  cant.setAttribute("aria-label", "Cantidad");

  const det = document.createElement("input");
  det.type = "text"; det.placeholder = "Detalle";
  det.setAttribute("aria-label", "Detalle");

  const prec = document.createElement("input");
  prec.type = "number"; prec.min = "0"; prec.step = "any"; prec.placeholder = "Precio";
  prec.setAttribute("aria-label", "Precio");

  const imp = document.createElement("span");
  imp.className = "importe";
  imp.textContent = plata(0);

  const quitar = document.createElement("button");
  quitar.type = "button"; quitar.className = "secundario chico"; quitar.textContent = "×";
  quitar.setAttribute("aria-label", "Quitar línea");
  quitar.addEventListener("click", () => { tr.remove(); recalcular(); });

  const recalcularLinea = () => {
    imp.textContent = plata(redondear((parseFloat(cant.value) || 0) * (parseFloat(prec.value) || 0)));
    recalcular();
  };
  cant.addEventListener("input", recalcularLinea);
  prec.addEventListener("input", recalcularLinea);

  tr.append(cant, det, prec, imp, quitar);
  tr._campos = { cant, det, prec };
  $("lineas").appendChild(tr);
}

function leerLineas() {
  const filas = [...$("lineas").children].map((tr) => ({
    cantidad: parseFloat(tr._campos.cant.value),
    detalle: tr._campos.det.value.trim(),
    precio: parseFloat(tr._campos.prec.value)
  }));
  return filas.filter((f) => f.detalle || !isNaN(f.cantidad) || !isNaN(f.precio));
}

function recalcular() {
  const total = leerLineas().reduce((s, f) => s + (f.cantidad || 0) * (f.precio || 0), 0);
  $("total-remito").textContent = plata(redondear(total));
}

function limpiarFormularioRemito() {
  $("remito-tipo").value = "cliente";
  actualizarTipo();
  $("remito-cliente").value = "";
  $("remito-fecha").value = hoy();
  $("lineas").replaceChildren();
  agregarLinea();
  recalcular();
}

$("btn-linea").addEventListener("click", agregarLinea);

$("form-remito").addEventListener("submit", async (e) => {
  e.preventDefault();
  estado("estado-remito", "", false);
  $("btn-imprimir-ultimo").hidden = true;

  const cliente = $("remito-cliente").value.trim();
  const fecha = $("remito-fecha").value;
  const sede = perfilActual.rol === "jefe" ? $("remito-sede").value : perfilActual.sede;
  const lineas = leerLineas();
  const esTraslado = $("remito-tipo").value === "traslado";
  const destino = esTraslado ? $("remito-destino").value : "";
  if (esTraslado && (!destino || !sedes[destino] || destino === sede)) return estado("estado-remito", "Elegí la sede de destino.", true);

  if (!cliente) return estado("estado-remito", "Escribí el cliente.", true);
  if (!fecha) return estado("estado-remito", "Elegí la fecha.", true);
  if (!sede || !sedes[sede]) return estado("estado-remito", "Tu usuario no tiene una sede válida.", true);
  if (lineas.length === 0) return estado("estado-remito", "Agregá al menos una línea.", true);
  for (const l of lineas) {
    if (!l.detalle || !(l.cantidad > 0) || isNaN(l.precio) || l.precio < 0) {
      return estado("estado-remito", "Cada línea necesita cantidad mayor a 0, detalle y precio.", true);
    }
  }
  const items = lineas.map((l) => ({
    cantidad: l.cantidad, detalle: l.detalle, precio: l.precio, importe: redondear(l.cantidad * l.precio)
  }));
  const total = redondear(items.reduce((s, i) => s + i.importe, 0));

  const b = $("btn-guardar-remito");
  b.disabled = true;
  b.textContent = "Guardando...";
  try {
    const sedeRef = doc(db, "sedes", sede);
    const numero = await runTransaction(db, async (tx) => {
      const s = await tx.get(sedeRef);
      if (!s.exists()) throw new Error("sede-inexistente");
      const n = (s.data().ultimoNumero || 0) + 1;
      tx.update(sedeRef, { ultimoNumero: n });
      tx.set(doc(db, "remitos", sede + "-" + n), {
        sede, numero: n, cliente, fecha, items, total,
        creadoPor: perfilActual.uid,
        creadoPorNombre: perfilActual.nombre,
        creadoEn: serverTimestamp(),
        anulado: false,
        ...(esTraslado ? { destino } : {})
      });
      return n;
    });
    estado("estado-remito", "Remito N° " + numeroLindo(numero) + " guardado (" + sedes[sede] + ").", false);
    ultimoGuardado = { sede, numero, cliente, fecha, items, total, creadoPorNombre: perfilActual.nombre };
    $("btn-imprimir-ultimo").textContent = "Imprimir / PDF del remito N° " + numeroLindo(numero);
    $("btn-imprimir-ultimo").hidden = false;
    limpiarFormularioRemito();
    await cargarRemitos();
  } catch (err) {
    estado("estado-remito", "No se pudo guardar (" + (err.code || err.message) + "). Revisá las reglas de Firestore.", true);
  } finally {
    b.disabled = false;
    b.textContent = "Guardar remito";
  }
});

/* ---------- Remitos: listado ---------- */
let remitosCache = [];

// Traslados entre sedes: los confirma en destino el encargado o el empleado de esa sede.
const puedeRecibir = (r) => r.destino && r.destino === perfilActual.sede && perfilActual.rol !== "jefe" && !r.anulado && !r.estadoRecepcion;
const coincideEstado = (r, e) => !e || (e === "anulado" ? !!r.anulado : !r.anulado && (
  e === "emitido" ? true : e === "pendiente" ? !!r.destino && !r.estadoRecepcion : r.estadoRecepcion === "con_diferencias"));

function panelRecepcion(r) {
  const panel = document.createElement("div");
  panel.className = "panel-recibir";
  const t = document.createElement("label");
  t.textContent = "Confirmar recepción: cantidad que llegó de cada línea";
  panel.appendChild(t);
  const campos = r.items.map((i) => {
    const fila = document.createElement("div");
    fila.className = "rec-fila";
    const txt = document.createElement("span");
    txt.textContent = i.detalle + " (enviado: " + i.cantidad + ")";
    const inp = document.createElement("input");
    inp.type = "number"; inp.min = "0"; inp.step = "any"; inp.value = i.cantidad;
    inp.setAttribute("aria-label", "Recibido: " + i.detalle);
    fila.append(txt, inp);
    panel.appendChild(fila);
    return inp;
  });
  const obs = document.createElement("input");
  obs.type = "text"; obs.maxLength = 200; obs.style.marginTop = "8px";
  obs.placeholder = "Observación (obligatoria si hay diferencias)";
  const err = document.createElement("p");
  err.className = "error"; err.setAttribute("role", "alert"); err.hidden = true;
  const ok = document.createElement("button");
  ok.type = "button"; ok.className = "chico"; ok.style.marginTop = "12px"; ok.textContent = "Confirmar recepción";
  panel.append(obs, err, ok);
  ok.addEventListener("click", async () => {
    const diferencias = [];
    for (let k = 0; k < campos.length; k++) {
      const rec = parseFloat(campos[k].value);
      if (isNaN(rec) || rec < 0) { err.textContent = "Revisá las cantidades recibidas."; err.hidden = false; return; }
      if (rec !== r.items[k].cantidad) diferencias.push({ indice: k, cantidadEnviada: r.items[k].cantidad, cantidadRecibida: rec });
    }
    const observacion = obs.value.trim();
    if (diferencias.length && observacion.length < 3) {
      err.textContent = "Hay diferencias: contá qué pasó en la observación."; err.hidden = false; obs.focus(); return;
    }
    err.hidden = true; ok.disabled = true; ok.textContent = "Guardando...";
    try {
      await updateDoc(doc(db, "remitos", r.sede + "-" + r.numero), {
        estadoRecepcion: diferencias.length ? "con_diferencias" : "recibido",
        recibidoPor: perfilActual.uid, recibidoPorNombre: perfilActual.nombre,
        recibidoEn: serverTimestamp(), diferencias, observacionRecepcion: observacion
      });
      await cargarRemitos();
    } catch (e) {
      err.textContent = "No se pudo confirmar (" + (e.code || e.message) + ")."; err.hidden = false;
      ok.disabled = false; ok.textContent = "Confirmar recepción";
    }
  });
  return panel;
}
async function cargarRemitos() {
  let q;
  if (perfilActual.rol === "jefe") q = collection(db, "remitos");
  else if (perfilActual.rol === "encargado") q = query(collection(db, "remitos"), where("sede", "==", perfilActual.sede));
  else q = query(collection(db, "remitos"), where("creadoPor", "==", perfilActual.uid));

  const snap = await getDocs(q);
  const mapa = new Map(snap.docs.map((d) => [d.id, d.data()]));
  if (perfilActual.rol !== "jefe") { // además, los traslados que llegan a mi sede
    (await getDocs(query(collection(db, "remitos"), where("destino", "==", perfilActual.sede))))
      .forEach((d) => mapa.set(d.id, d.data()));
  }
  remitosCache = [...mapa.values()]
    .sort((a, b) => (b.creadoEn?.toMillis?.() ?? 0) - (a.creadoEn?.toMillis?.() ?? 0));
  renderRemitos();
}

// Filtros del historial: se aplican sobre lo ya cargado (no vuelven a consultar Firestore).
function renderRemitos() {
  const lista = $("lista-remitos");
  lista.replaceChildren();
  const sedeF = $("f-sede").value, estadoF = $("f-estado").value;
  const desde = $("f-desde").value, hasta = $("f-hasta").value;
  const filtrados = remitosCache.filter((r) =>
    (!sedeF || r.sede === sedeF) &&
    coincideEstado(r, estadoF) &&
    (!desde || r.fecha >= desde) && (!hasta || r.fecha <= hasta));
  const remitos = filtrados.slice(0, 100);
  const pend = remitosCache.filter((r) => r.destino && !r.estadoRecepcion && !r.anulado &&
    (perfilActual.rol === "jefe" || r.destino === perfilActual.sede)).length;
  const av = $("aviso-recepcion");
  av.hidden = pend === 0;
  av.textContent = perfilActual.rol === "jefe"
    ? pend + (pend === 1 ? " traslado esperando recepción" : " traslados esperando recepción")
    : "Tenés " + pend + (pend === 1 ? " traslado" : " traslados") + " por recibir. Tocá para verlos.";
  $("vacio-remitos").textContent = remitosCache.length ? "No hay remitos con esos filtros." : "Todavía no hay remitos.";
  $("vacio-remitos").hidden = remitos.length > 0;
  $("contador-remitos").textContent = filtrados.length > remitos.length
    ? "Mostrando los 100 más recientes de " + filtrados.length
    : filtrados.length + (filtrados.length === 1 ? " remito" : " remitos");

  for (const r of remitos) {
    const det = document.createElement("details");
    const sum = document.createElement("summary");
    const add = (cls, txt) => { const s = document.createElement("span"); s.className = cls; s.textContent = txt; sum.appendChild(s); };
    add("r-num", (sedes[r.sede] || r.sede) + " · N° " + numeroLindo(r.numero));
    add("r-cli", r.cliente);
    add("suave", fechaLinda(r.fecha));
    let chipCls = r.anulado ? "chip rojo" : "chip verde", chipTxt = r.anulado ? "ANULADO" : "Emitido";
    if (!r.anulado && r.destino) {
      if (r.estadoRecepcion === "recibido") chipTxt = "Recibido";
      else if (r.estadoRecepcion === "con_diferencias") { chipCls = "chip ambar"; chipTxt = "Con diferencias"; }
      else { chipCls = "chip gris"; chipTxt = "Pendiente"; }
    }
    add(chipCls, chipTxt);
    add("r-total", plata(r.total));
    det.appendChild(sum);
    if (r.anulado) det.className = "anulado";

    const tabla = document.createElement("div");
    tabla.className = "detalle";
    for (const i of r.items) {
      const fila = document.createElement("div");
      const izq = document.createElement("span");
      izq.textContent = i.cantidad + " × " + i.detalle + " (" + plata(i.precio) + ")";
      const der = document.createElement("span");
      der.textContent = plata(i.importe);
      fila.append(izq, der);
      tabla.appendChild(fila);
    }
    const pie = document.createElement("p");
    pie.className = "suave";
    pie.textContent = "Cargado por " + r.creadoPorNombre + ". Total: " + plata(r.total);
    const bImp = document.createElement("button");
    bImp.type = "button";
    bImp.className = "secundario chico";
    bImp.textContent = "Imprimir / PDF";
    bImp.addEventListener("click", () => imprimirRemito(r));
    det.append(tabla, pie);

    if (r.anulado) {
      const an = document.createElement("p");
      an.className = "error";
      const cuando = r.anuladoEn?.toDate ? " el " + r.anuladoEn.toDate().toLocaleDateString("es-AR") : "";
      an.textContent = "Anulado por " + (r.anuladoPorNombre || "?") + cuando + ". Motivo: " + r.motivo;
      det.appendChild(an);
    }

    if (r.destino) {
      const info = document.createElement("p");
      info.className = "suave";
      const cuando = r.recibidoEn?.toDate ? " el " + r.recibidoEn.toDate().toLocaleDateString("es-AR") : "";
      const estadoTxt = r.estadoRecepcion
        ? (r.estadoRecepcion === "recibido" ? "Recibido" : "Recibido con diferencias") + " por " + (r.recibidoPorNombre || "?") + cuando +
          (r.observacionRecepcion ? ". " + r.observacionRecepcion : "")
        : "Pendiente de recepción";
      const dirDestino = direccionSede(r.destino);
      info.textContent = "Destino: " + (sedes[r.destino] || r.destino) + (dirDestino ? " (" + dirDestino + ")" : "") + ". " + estadoTxt + ".";
      det.appendChild(info);
      for (const d of r.diferencias || []) {
        const p = document.createElement("p");
        p.className = "error";
        p.textContent = (r.items[d.indice]?.detalle || "Línea " + (d.indice + 1)) + ": enviado " + d.cantidadEnviada + ", recibido " + d.cantidadRecibida;
        det.appendChild(p);
      }
      if (puedeRecibir(r)) det.appendChild(panelRecepcion(r));
    }
    let panelAnular = null;
    const acciones = document.createElement("div");
    acciones.className = "acciones";
    acciones.appendChild(bImp);

    if (!r.anulado && (perfilActual.rol === "jefe" || perfilActual.rol === "encargado")) {
      const bAn = document.createElement("button");
      bAn.type = "button";
      bAn.className = "secundario chico peligro";
      bAn.textContent = "Anular";
      // Panel de anulación dentro de la página (sin ventanas emergentes)
      const panel = document.createElement("div");
      panel.className = "panel-anular";
      panel.hidden = true;

      const lbl = document.createElement("label");
      lbl.textContent = "Motivo de la anulación";
      const sel = document.createElement("select");
      sel.id = "cat-" + r.sede + "-" + r.numero;
      MOTIVOS.forEach((m) => { const o = document.createElement("option"); o.value = o.textContent = m; sel.appendChild(o); });
      lbl.htmlFor = sel.id;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.maxLength = 150;
      inp.placeholder = "Detalle (obligatorio si elegís «Otro»)";
      inp.style.marginTop = "8px";

      const err = document.createElement("p");
      err.className = "error";
      err.setAttribute("role", "alert");
      err.hidden = true;

      const bOk = document.createElement("button");
      bOk.type = "button";
      bOk.className = "chico peligro-solido";
      bOk.textContent = "Confirmar anulación";
      const bNo = document.createElement("button");
      bNo.type = "button";
      bNo.className = "secundario chico";
      bNo.textContent = "Cancelar";
      const filaBtn = document.createElement("div");
      filaBtn.className = "acciones";
      filaBtn.append(bOk, bNo);

      panel.append(lbl, sel, inp, err, filaBtn);
      panelAnular = panel;

      const cerrar = () => {
        panel.hidden = true;
        bAn.hidden = false;
        inp.value = "";
        err.hidden = true;
      };
      bAn.addEventListener("click", () => {
        panel.hidden = false;
        bAn.hidden = true;
        inp.focus();
      });
      bNo.addEventListener("click", cerrar);
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); bOk.click(); }
        if (ev.key === "Escape") cerrar();
      });
      bOk.addEventListener("click", async () => {
        const detalle = inp.value.trim();
        if (sel.value === "Otro" && detalle.length < 3) {
          err.textContent = "Contanos el motivo (al menos 3 letras).";
          err.hidden = false;
          inp.focus();
          return;
        }
        const motivo = detalle ? sel.value + SEP + detalle : sel.value;
        err.hidden = true;
        bOk.disabled = true;
        bNo.disabled = true;
        bOk.textContent = "Anulando...";
        try {
          await updateDoc(doc(db, "remitos", r.sede + "-" + r.numero), {
            anulado: true,
            anuladoPor: perfilActual.uid,
            anuladoPorNombre: perfilActual.nombre,
            anuladoEn: serverTimestamp(),
            motivo: motivo.slice(0, 200)
          });
          estado("estado-remito", "Remito N° " + numeroLindo(r.numero) + " anulado.", false);
          await cargarRemitos();
        } catch (e) {
          err.textContent = "No se pudo anular (" + (e.code || e.message) + ").";
          err.hidden = false;
          bOk.disabled = false;
          bNo.disabled = false;
          bOk.textContent = "Confirmar anulación";
        }
      });
      acciones.appendChild(bAn);
    }
    det.appendChild(acciones);
    if (panelAnular) det.appendChild(panelAnular);
    lista.appendChild(det);
  }
}

function armarFiltros() {
  const fs = $("f-sede");
  fs.replaceChildren(new Option("Todas las sedes", ""));
  Object.entries(sedes).forEach(([id, n]) => fs.add(new Option(n, id)));
  $("f-sede-campo").hidden = perfilActual.rol !== "jefe"; // encargado y empleado ya ven solo lo suyo
  $("f-estado").value = "";
  $("f-desde").value = "";
  $("f-hasta").value = "";
}
["f-sede", "f-estado", "f-desde", "f-hasta"].forEach((id) => $(id).addEventListener("change", renderRemitos));
$("btn-limpiar-filtros").addEventListener("click", () => { armarFiltros(); renderRemitos(); });
$("aviso-recepcion").addEventListener("click", () => { $("f-estado").value = "pendiente"; renderRemitos(); });

/* ---------- Tipo de remito: venta a cliente o traslado a otra sede ---------- */
function armarDestinos() {
  const origen = perfilActual.rol === "jefe" ? $("remito-sede").value : perfilActual.sede;
  const sel = $("remito-destino");
  const previo = sel.value;
  sel.replaceChildren();
  Object.entries(sedes).filter(([id]) => id !== origen).forEach(([id, n]) => sel.add(new Option(n, id)));
  if ([...sel.options].some((o) => o.value === previo)) sel.value = previo;
}
function actualizarTipo() {
  const traslado = $("remito-tipo").value === "traslado";
  const c = $("remito-cliente");
  const eraTraslado = $("campo-cliente").hidden;
  $("campo-destino").hidden = !traslado;
  $("campo-cliente").hidden = traslado;   // en un traslado no hay "Señor/es"
  $("info-destino").hidden = !traslado;   // se muestra la sede de destino con su dirección
  c.required = !traslado;
  if (traslado) {
    armarDestinos();
    const id = $("remito-destino").value;
    c.value = "Traslado a " + (sedes[id] || ""); // se guarda internamente para el listado
    $("destino-nombre").textContent = "Destino: " + (sedes[id] || "");
    $("destino-dir").textContent = direccionSede(id) || "Esta sede todavía no tiene dirección cargada.";
  } else if (eraTraslado) c.value = "";
}
["remito-tipo", "remito-destino", "remito-sede"].forEach((id) => $(id).addEventListener("change", actualizarTipo));

/* ---------- Usuarios (panel del jefe) ---------- */
async function cargarUsuarios() {
  const lista = $("lista-usuarios");
  lista.replaceChildren();
  const snap = await getDocs(collection(db, "usuarios"));
  const miUid = auth.currentUser.uid;
  const filas = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));

  for (const u of filas) {
    const li = document.createElement("li");
    const info = document.createElement("div");
    const nombre = document.createElement("strong");
    nombre.textContent = u.nombre || "(sin nombre)";
    const detalle = document.createElement("span");
    detalle.className = "suave";
    detalle.textContent = "@" + (u.usuario || "?") + (u.sede ? " · " + (sedes[u.sede] || u.sede) : "");
    const chips = document.createElement("div");
    chips.className = "chips";
    const chip = (cls, txt) => { const s = document.createElement("span"); s.className = "chip " + cls; s.textContent = txt; chips.appendChild(s); };
    chip("azul", u.rol);
    chip(u.activo ? "verde" : "gris", u.activo ? "Activo" : "Inactivo");
    if (!u.activo) li.classList.add("inactivo");
    info.append(nombre, detalle, chips);
    li.appendChild(info);

    if (u.id !== miUid && u.rol !== "jefe") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "secundario chico" + (u.activo ? " peligro" : "");
      b.textContent = u.activo ? "Desactivar" : "Reactivar";
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          await updateDoc(doc(db, "usuarios", u.id), { activo: !u.activo });
          await cargarUsuarios();
        } catch (err) {
          estado("estado-crear", "No se pudo cambiar el estado (" + err.code + ").", true);
          b.disabled = false;
        }
      });
      li.appendChild(b);
    }
    lista.appendChild(li);
  }
}

$("form-crear").addEventListener("submit", async (e) => {
  e.preventDefault();
  estado("estado-crear", "", false);
  const nombre = $("nuevo-nombre").value.trim();
  const usuario = $("nuevo-usuario").value.trim().toLowerCase();
  const pin = $("nuevo-pin").value;
  const rol = $("nuevo-rol").value;
  const sede = $("nuevo-sede").value;

  if (!nombre) return estado("estado-crear", "Escribí el nombre.", true);
  if (!/^[a-z0-9._-]+$/.test(usuario)) {
    return estado("estado-crear", "El usuario solo puede tener letras, números, punto, guion y guion bajo.", true);
  }
  if (!/^\d{6,}$/.test(pin)) return estado("estado-crear", "El PIN tiene que tener al menos 6 números.", true);
  if (!sede) return estado("estado-crear", "Elegí una sede.", true);

  const b = $("btn-crear");
  b.disabled = true;
  b.textContent = "Creando...";
  try {
    const cred = await createUserWithEmailAndPassword(authSec, usuario + DOMINIO, pin);
    try {
      await setDoc(doc(db, "usuarios", cred.user.uid), { nombre, usuario, rol, sede, activo: true });
    } catch (err) {
      estado("estado-crear", "Se creó el acceso pero falló el perfil (" + err.code + "). Revisá las reglas de Firestore.", true);
      return;
    } finally {
      await signOut(authSec);
    }
    estado("estado-crear", "Usuario \"" + usuario + "\" creado.", false);
    $("form-crear").reset();
    await cargarUsuarios();
  } catch (err) {
    estado("estado-crear",
      err.code === "auth/email-already-in-use" ? "Ese nombre de usuario ya existe." :
      err.code === "auth/weak-password" ? "El PIN es muy débil: usá al menos 6 números." :
      "No se pudo crear (" + err.code + ").", true
    );
  } finally {
    b.disabled = false;
    b.textContent = "Crear usuario";
  }
});

/* ---------- Dashboard de anulaciones (jefe: todas las sedes; encargado: su sede) ---------- */
let dashDatos = [];
// Motivos escritos a mano (antes de que existieran las categorías): se agrupan por palabras clave.
const PALABRAS = [
  ["Cantidad incorrecta", /cantidad/],
  ["Precio incorrecto", /precio|importe|monto/],
  ["Remito duplicado", /duplicad|repetid/],
  ["Mercadería no enviada o devuelta", /devuelt|devoluc|no se envi|no enviad|rechaz/],
  ["Cliente o datos incorrectos", /cliente|nombre|dato/],
  ["Producto o detalle incorrecto", /producto|detalle|articulo|mercaderia/]
];
const categoriaDe = (motivo) => {
  const txt = String(motivo || "");
  const pref = txt.split(SEP)[0].trim();
  if (MOTIVOS.includes(pref)) return pref;
  const n = txt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const hit = PALABRAS.find(([, re]) => re.test(n));
  return hit ? hit[0] : "Otro (texto libre)";
};

async function cargarDashboard() {
  const jefe = perfilActual.rol === "jefe";
  const selSede = $("dash-sede");
  if (jefe && selSede.options.length === 0) {
    selSede.add(new Option("Todas las sedes", ""));
    Object.entries(sedes).forEach(([id, n]) => selSede.add(new Option(n, id)));
  }
  $("dash-sede-campo").hidden = !jefe;
  $("dash-sede-card").hidden = !jefe;
  $("dash-estado").textContent = "Cargando…";
  const q = jefe ? collection(db, "remitos") : query(collection(db, "remitos"), where("sede", "==", perfilActual.sede));
  try {
    dashDatos = (await getDocs(q)).docs.map((d) => d.data());
    $("dash-estado").textContent = "";
    renderDashboard();
  } catch (err) {
    $("dash-estado").textContent = "No se pudo cargar (" + (err.code || err.message) + ").";
  }
}

function renderDashboard() {
  const dias = Number($("dash-periodo").value);
  const sedeF = $("dash-sede").value;
  let desde = "";
  if (dias) {
    const d = new Date();
    d.setDate(d.getDate() - dias);
    desde = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  const base = dashDatos.filter((r) => (!desde || r.fecha >= desde) && (!sedeF || r.sede === sedeF));
  const anul = base.filter((r) => r.anulado);
  $("kpi-emitidos").textContent = base.length;
  $("kpi-anulados").textContent = anul.length;
  $("kpi-pct").textContent = (base.length ? Math.round((anul.length / base.length) * 1000) / 10 : 0) + "%";
  $("kpi-monto").textContent = plata(redondear(anul.reduce((s, r) => s + (r.total || 0), 0)));

  const contar = (clave) => {
    const m = {};
    anul.forEach((r) => { const k = clave(r) || "—"; m[k] = (m[k] || 0) + 1; });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  };
  const barras = (id, pares) => {
    const cont = $(id);
    cont.replaceChildren();
    if (!pares.length) {
      const p = document.createElement("p");
      p.className = "suave";
      p.textContent = "Sin anulaciones en este período.";
      cont.appendChild(p);
      return;
    }
    const max = pares[0][1];
    for (const [k, n] of pares) {
      const fila = document.createElement("div");
      fila.className = "barra";
      const t = document.createElement("span");
      t.textContent = k;
      const pista = document.createElement("span");
      pista.className = "barra-p";
      const rel = document.createElement("i");
      rel.style.width = (n / max) * 100 + "%";
      pista.appendChild(rel);
      const v = document.createElement("span");
      v.className = "barra-v";
      v.textContent = n + " (" + Math.round((n / anul.length) * 100) + "%)";
      fila.append(t, pista, v);
      cont.appendChild(fila);
    }
  };
  barras("dash-motivos", contar((r) => categoriaDe(r.motivo)));
  barras("dash-cargo", contar((r) => r.creadoPorNombre));
  barras("dash-sedes", contar((r) => sedes[r.sede] || r.sede));

  const lista = $("dash-lista");
  lista.replaceChildren();
  const ultimas = [...anul].sort((a, b) => (b.anuladoEn?.toMillis?.() ?? 0) - (a.anuladoEn?.toMillis?.() ?? 0)).slice(0, 15);
  for (const r of ultimas) {
    const li = document.createElement("li");
    const info = document.createElement("div");
    const t = document.createElement("strong");
    t.textContent = (sedes[r.sede] || r.sede) + " · N° " + numeroLindo(r.numero) + " · " + plata(r.total);
    const a = document.createElement("span");
    a.className = "suave";
    a.textContent = "Cargó " + r.creadoPorNombre + " · anuló " + (r.anuladoPorNombre || "?");
    const m = document.createElement("span");
    m.textContent = r.motivo;
    info.append(t, a, m);
    li.appendChild(info);
    lista.appendChild(li);
  }
}
$("dash-periodo").addEventListener("change", renderDashboard);
$("dash-sede").addEventListener("change", renderDashboard);

/* ---------- Pestañas (solo jefe; la seguridad real está en firestore.rules) ---------- */
function mostrarTab(t) {
  const jefe = perfilActual?.rol === "jefe";
  const analiza = jefe || perfilActual?.rol === "encargado";
  $("panel-remitos").hidden = t !== "remitos";
  $("panel-anulaciones").hidden = !(analiza && t === "anulaciones");
  $("panel-jefe").hidden = !(jefe && t === "usuarios");
  if (analiza && t === "anulaciones") cargarDashboard();
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
}
document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => mostrarTab(b.dataset.tab)));

/* ---------- Sesión ---------- */
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    perfilActual = null;
    vistaApp.hidden = true;
    vistaLogin.hidden = false;
    $("panel-jefe").hidden = true;
    form.reset();
    return;
  }
  try {
    const snap = await getDoc(doc(db, "usuarios", user.uid));
    if (!snap.exists()) {
      await signOut(auth);
      return mostrarError("Tu usuario no tiene perfil cargado. Avisale al jefe.");
    }
    const datos = snap.data();
    if (datos.activo !== true) {
      await signOut(auth);
      return mostrarError("Este usuario está desactivado.");
    }
    if (!TITULOS[datos.rol]) {
      await signOut(auth);
      return mostrarError("Tu usuario tiene un rol no válido: " + datos.rol);
    }
    if (datos.rol !== "jefe" && !datos.sede) {
      await signOut(auth);
      return mostrarError("Tu usuario no tiene sede asignada. Avisale al jefe.");
    }
    perfilActual = { uid: user.uid, ...datos };

    $("titulo-app").textContent = TITULOS[datos.rol];
    $("saludo").textContent = datos.nombre + " (" + datos.rol + ")";
    vistaLogin.hidden = true;
    vistaApp.hidden = false;

    const esJefe = datos.rol === "jefe";
    $("tabs").hidden = datos.rol === "empleado";
    $("tab-usuarios").hidden = !esJefe;
    mostrarTab("remitos");
    $("campo-sede-remito").hidden = !esJefe;

    await cargarSedes();
    armarFiltros();
    $("sede-fija").textContent = esJefe ? "" : "Sede: " + (sedes[datos.sede] || datos.sede);
    limpiarFormularioRemito();
    await cargarRemitos();
    if (esJefe) await cargarUsuarios();
  } catch (err) {
    await signOut(auth);
    mostrarError("No se pudieron leer tus datos (" + (err.code || err.message) + "). Revisá las reglas de Firestore.");
  }
});
