import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, collection }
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

let sedes = {}; // { S1: "Sede 1", ... }

function mostrarError(texto) {
  msg.textContent = texto;
  msg.hidden = !texto;
}

function estadoCrear(texto, esError) {
  const el = $("estado-crear");
  el.textContent = texto;
  el.hidden = !texto;
  el.className = esError ? "error" : "ok";
}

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

/* ---------- Sedes y usuarios (panel del jefe) ---------- */
async function cargarSedes() {
  const snap = await getDocs(collection(db, "sedes"));
  sedes = {};
  const select = $("nuevo-sede");
  select.replaceChildren();
  snap.forEach((d) => {
    sedes[d.id] = d.data().nombre;
    const op = document.createElement("option");
    op.value = d.id;
    op.textContent = d.data().nombre;
    select.appendChild(op);
  });
}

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
          estadoCrear("No se pudo cambiar el estado (" + err.code + ").", true);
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
  estadoCrear("", false);
  const nombre = $("nuevo-nombre").value.trim();
  const usuario = $("nuevo-usuario").value.trim().toLowerCase();
  const pin = $("nuevo-pin").value;
  const rol = $("nuevo-rol").value;
  const sede = $("nuevo-sede").value;

  if (!nombre) return estadoCrear("Escribí el nombre.", true);
  if (!/^[a-z0-9._-]+$/.test(usuario)) {
    return estadoCrear("El usuario solo puede tener letras, números, punto, guion y guion bajo.", true);
  }
  if (!/^\d{6,}$/.test(pin)) return estadoCrear("El PIN tiene que tener al menos 6 números.", true);
  if (!sede) return estadoCrear("Elegí una sede.", true);

  const b = $("btn-crear");
  b.disabled = true;
  b.textContent = "Creando...";
  try {
    const cred = await createUserWithEmailAndPassword(authSec, usuario + DOMINIO, pin);
    try {
      await setDoc(doc(db, "usuarios", cred.user.uid), { nombre, usuario, rol, sede, activo: true });
    } catch (err) {
      estadoCrear("Se creó el acceso pero falló el perfil (" + err.code + "). Revisá las reglas de Firestore y avisame.", true);
      return;
    } finally {
      await signOut(authSec);
    }
    estadoCrear("Usuario \"" + usuario + "\" creado.", false);
    $("form-crear").reset();
    await cargarUsuarios();
  } catch (err) {
    estadoCrear(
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
    $("titulo-app").textContent = TITULOS[datos.rol];
    $("saludo").textContent = datos.nombre + " (" + (datos.usuario || user.email) + ")";
    vistaLogin.hidden = true;
    vistaApp.hidden = false;

    const esJefe = datos.rol === "jefe";
    $("panel-jefe").hidden = !esJefe;
    $("texto-simple").hidden = esJefe;
    if (esJefe) {
      await cargarSedes();
      await cargarUsuarios();
    }
  } catch (err) {
    await signOut(auth);
    mostrarError("No se pudieron leer tus datos (" + err.code + "). Revisá las reglas de Firestore.");
  }
});
