import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, doc, getDoc }
  from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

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

function mostrarError(texto) {
  msg.textContent = texto;
  msg.hidden = !texto;
}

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

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    vistaApp.hidden = true;
    vistaLogin.hidden = false;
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
    $("saludo").textContent = datos.nombre + " (" + datos.usuario + ")";
    vistaLogin.hidden = true;
    vistaApp.hidden = false;
  } catch (err) {
    await signOut(auth);
    mostrarError("No se pudieron leer tus datos (" + err.code + "). Revisá las reglas de Firestore.");
  }
});