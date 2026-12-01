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

let sedes = {};        // { S1: "Urban", ... }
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
function imprimirRemito(r) {
  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };
  const nombreSede = sedes[r.sede] || r.sede;
  const h = $("hoja-remito");
  h.replaceChildren();

  const cab = el("div", "h-cab");
  const izq = el("div");
  izq.append(el("div", "h-marca", "Bloom"), el("div", null, nombreSede));
  const der = el("div", "h-der");
  der.append(el("div", "h-num", "Remito N° " + numeroLindo(r.numero)), el("div", null, "Fecha: " + fechaLinda(r.fecha)));
  cab.append(izq, der);

  const cli = el("div", "h-cli");
  cli.append(el("strong", null, "Señor/es: "), document.createTextNode(r.cliente));

  const tabla = el("table", "h-tabla");
  const thead = el("thead");
  const trh = el("tr");
  ["Cant.", "Detalle", "Precio", "Importe"].forEach((t, i) => trh.appendChild(el("th", i >= 2 ? "h-der" : null, t)));
  thead.appendChild(trh);
  const tbody = el("tbody");
  for (const i of r.items) {
    const tr = el("tr");
    tr.append(el("td", null, String(i.cantidad)), el("td", null, i.detalle),
      el("td", "h-der", plata(i.precio)), el("td", "h-der", plata(i.importe)));
    tbody.appendChild(tr);
  }
  tabla.append(thead, tbody);

  const total = el("div", "h-total", "Total: " + plata(r.total));
  const pie = el("div", "h-pie", "Cargado por " + r.creadoPorNombre + " · Documento no válido como factura");
  h.append(cab, cli, tabla, total, pie);

  const tituloViejo = document.title;
  document.title = "Remito " + nombreSede + " " + numeroLindo(r.numero);
  window.addEventListener("afterprint", () => { document.title = tituloViejo; }, { once: true });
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
  const selects = [$("nuevo-sede"), $("remito-sede")];
  selects.forEach((s) => s.replaceChildren());
  snap.forEach((d) => {
    sedes[d.id] = d.data().nombre;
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
        anulado: false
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
async function cargarRemitos() {
  const lista = $("lista-remitos");
  lista.replaceChildren();

  let q;
  if (perfilActual.rol === "jefe") q = collection(db, "remitos");
  else if (perfilActual.rol === "encargado") q = query(collection(db, "remitos"), where("sede", "==", perfilActual.sede));
  else q = query(collection(db, "remitos"), where("creadoPor", "==", perfilActual.uid));

  const snap = await getDocs(q);
  const remitos = snap.docs.map((d) => d.data())
    .sort((a, b) => (b.creadoEn?.toMillis?.() ?? 0) - (a.creadoEn?.toMillis?.() ?? 0))
    .slice(0, 50);

  $("vacio-remitos").hidden = remitos.length > 0;

  for (const r of remitos) {
    const det = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = (sedes[r.sede] || r.sede) + " · N° " + numeroLindo(r.numero) + " · " +
      r.cliente + " · " + fechaLinda(r.fecha) + " · " + plata(r.total);
    det.appendChild(sum);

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
    det.append(tabla, pie, bImp);
    lista.appendChild(det);
  }
}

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
    const sedeTxt = u.sede ? " · " + (sedes[u.sede] || u.sede) : "";
    detalle.textContent = " " + (u.usuario || "?") + " · " + u.rol + sedeTxt + (u.activo ? "" : " · desactivado");
    info.append(nombre, detalle);
    li.appendChild(info);

    if (u.id !== miUid && u.rol !== "jefe") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "secundario chico";
      b.textContent = u.activo ? "Desactivar" : "Activar";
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
    $("saludo").textContent = datos.nombre + " (" + (datos.usuario || user.email) + ")";
    vistaLogin.hidden = true;
    vistaApp.hidden = false;

    const esJefe = datos.rol === "jefe";
    $("panel-jefe").hidden = !esJefe;
    $("campo-sede-remito").hidden = !esJefe;

    await cargarSedes();
    $("sede-fija").textContent = esJefe ? "" : "Sede: " + (sedes[datos.sede] || datos.sede);
    limpiarFormularioRemito();
    await cargarRemitos();
    if (esJefe) await cargarUsuarios();
  } catch (err) {
    await signOut(auth);
    mostrarError("No se pudieron leer tus datos (" + (err.code || err.message) + "). Revisá las reglas de Firestore.");
  }
});
