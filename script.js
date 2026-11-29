
// Importar Firebase y sus servicios
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
    getDatabase,
    ref,
    set,
    get,
    update,
    push,
    onValue,
    onChildAdded
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";

import {
    getAuth,
    signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";


// Configuración del proyecto Firebase
const firebaseConfig = {
    apiKey: "AIzaSyDOR1PQnQB6xu_jLqlwU0D3OYk1fM_xQNg",
    authDomain: "webrtc-videocall-7cd8b.firebaseapp.com",
    databaseURL: "https://webrtc-videocall-7cd8b-default-rtdb.firebaseio.com",
    projectId: "webrtc-videocall-7cd8b",
    storageBucket: "webrtc-videocall-7cd8b.firebasestorage.app",
    messagingSenderId: "1048954839742",
    appId: "1:1048954839742:web:1766fb21d085cb0e4274ef"
};


// Inicializar Firebase
const app = initializeApp(firebaseConfig);
const database = getDatabase(app);
const auth = getAuth(app);


// Identificar los elementos de la página
const videoLocal = document.getElementById("videoLocal");
const videoRemoto = document.getElementById("videoRemoto");

const btnCamara = document.getElementById("btnCamara");
const btnCrear = document.getElementById("btnCrear");
const btnUnirse = document.getElementById("btnUnirse");
const btnFinalizar = document.getElementById("btnFinalizar");

const codigoSala = document.getElementById("codigoSala");
const codigoGenerado = document.getElementById("codigoGenerado");
const estado = document.getElementById("estado");


// Variables para administrar la llamada
let flujoLocal = null;
let conexion = null;
let salaActual = null;
let cerrandoLlamada = false;
let respuestaProcesada = false;

let candidatosPendientes = [];

let detenerRespuesta = null;
let detenerCandidatosPropios = null;
let detenerCandidatosRemotos = null;
let detenerEstado = null;


// Autenticar al participante en Firebase
const autenticacionLista = signInAnonymously(auth)
    .then(() => {
        estado.textContent = "Estado: Conectado a Firebase";
    })
    .catch(error => {
        console.error("Error de autenticación:", error);
        estado.textContent = "Error de autenticación en Firebase";
        throw error;
    });


// Activar la cámara y el micrófono
async function activarCamara() {
    try {
        if (flujoLocal) return;

        flujoLocal = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true
        });

        videoLocal.srcObject = flujoLocal;
        estado.textContent = "Estado: Cámara y micrófono activados";

    } catch (error) {
        console.error("Error al activar los dispositivos:", error);
        estado.textContent = "No se pudo activar la cámara o el micrófono";
    }
}


// Obtener los servidores ICE desde nuestro backend
async function obtenerConfiguracionICE() {
    const respuesta = await fetch("/api/ice");

    if (!respuesta.ok) {
        throw new Error("No se pudo obtener la configuración TURN");
    }

    const configuracion = await respuesta.json();

    if (!configuracion.iceServers || configuracion.iceServers.length === 0) {
        throw new Error("Metered no devolvió servidores ICE");
    }

    return configuracion.iceServers;
}


// Crear la conexión WebRTC con STUN y TURN
async function crearConexion() {
    const servidoresICE = await obtenerConfiguracionICE();

    conexion = new RTCPeerConnection({
        iceServers: servidoresICE
    });

    // Agregar la cámara y el micrófono locales
    flujoLocal.getTracks().forEach(pista => {
        conexion.addTrack(pista, flujoLocal);
    });

    // Recibir el video y audio del compañero
    conexion.ontrack = event => {
        videoRemoto.srcObject = event.streams[0];
        estado.textContent = "Estado: Video y audio recibidos";
    };

    // Mostrar el estado de la conexión
    conexion.onconnectionstatechange = () => {
        if (conexion) {
            estado.textContent =
                "Estado WebRTC: " + conexion.connectionState;
        }
    };
}


// Enviar los candidatos ICE propios a Firebase
function configurarCandidatos(ruta) {
    conexion.onicecandidate = async event => {
        if (event.candidate && conexion) {
            const candidatoRef = push(ref(database, ruta));

            await set(candidatoRef, event.candidate.toJSON());
        }
    };
}


// Agregar candidatos recibidos del otro participante
async function agregarCandidato(candidato) {
    if (!conexion) return;

    if (!conexion.remoteDescription) {
        candidatosPendientes.push(candidato);
        return;
    }

    try {
        await conexion.addIceCandidate(
            new RTCIceCandidate(candidato)
        );
    } catch (error) {
        console.error("Error al agregar candidato ICE:", error);
    }
}


// Procesar candidatos que llegaron antes de la descripción remota
async function procesarCandidatosPendientes() {
    while (candidatosPendientes.length > 0) {
        const candidato = candidatosPendientes.shift();
        await agregarCandidato(candidato);
    }
}


// Escuchar los candidatos ICE del otro participante
function recibirCandidatos(ruta) {
    const detener = onChildAdded(
        ref(database, ruta),
        async snapshot => {
            if (snapshot.exists()) {
                await agregarCandidato(snapshot.val());
            }
        }
    );

    detenerCandidatosRemotos = detener;
}


// Escuchar si el otro participante finalizó la llamada
function escucharEstadoSala() {
    detenerEstado = onValue(
        ref(database, "salas/" + salaActual + "/estado"),
        async snapshot => {
            if (snapshot.val() === "cerrada" && !cerrandoLlamada) {
                await limpiarLlamada(false);
                estado.textContent =
                    "El otro participante finalizó la llamada";
            }
        }
    );
}


// Crear una sala y generar una oferta
async function crearSala() {
    try {
        await autenticacionLista;

        if (!flujoLocal) {
            await activarCamara();
        }

        if (!flujoLocal) return;

        estado.textContent = "Estado: Preparando conexión TURN...";

        await limpiarConexionesAnteriores();

        const salaRef = push(ref(database, "salas"));
        salaActual = salaRef.key;

        await set(salaRef, {
            creador: auth.currentUser.uid,
            fecha: Date.now(),
            estado: "abierta"
        });

        codigoGenerado.textContent = "Código de sala: " + salaActual;
        codigoSala.value = salaActual;

        await crearConexion();

        configurarCandidatos(
            "salas/" + salaActual + "/candidatosCreador"
        );

        escucharEstadoSala();

        const oferta = await conexion.createOffer();
        await conexion.setLocalDescription(oferta);

        await update(salaRef, {
            oferta: {
                type: oferta.type,
                sdp: oferta.sdp
            }
        });

        // Esperar la respuesta del compañero
        detenerRespuesta = onValue(
            ref(database, "salas/" + salaActual + "/respuesta"),
            async snapshot => {
                const respuesta = snapshot.val();

                if (respuesta && conexion && !respuestaProcesada) {
                    respuestaProcesada = true;

                    try {
                        await conexion.setRemoteDescription(
                            new RTCSessionDescription(respuesta)
                        );

                        await procesarCandidatosPendientes();

                        recibirCandidatos(
                            "salas/" + salaActual + "/candidatosCompañero"
                        );

                        estado.textContent =
                            "Estado: Conectando con el compañero";

                    } catch (error) {
                        console.error("Error al recibir respuesta:", error);
                        estado.textContent = "Error al recibir la respuesta";
                    }
                }
            }
        );

        estado.textContent = "Estado: Sala creada. Comparte el código";

    } catch (error) {
        console.error("Error al crear la sala:", error);
        estado.textContent = "No se pudo crear la sala: " + error.message;
    }
}


// Unirse a una sala existente
async function unirseSala() {
    try {
        await autenticacionLista;

        const codigo = codigoSala.value.trim();

        if (!codigo) {
            estado.textContent = "Escribe el código de la sala";
            return;
        }

        if (!flujoLocal) {
            await activarCamara();
        }

        if (!flujoLocal) return;

        estado.textContent = "Estado: Preparando conexión TURN...";

        await limpiarConexionesAnteriores();

        const salaRef = ref(database, "salas/" + codigo);
        const resultado = await get(salaRef);

        if (!resultado.exists() ||
            !resultado.val().oferta ||
            resultado.val().estado === "cerrada") {

            estado.textContent = "La sala no existe o está cerrada";
            return;
        }

        salaActual = codigo;

        await crearConexion();

        configurarCandidatos(
            "salas/" + salaActual + "/candidatosCompañero"
        );

        escucharEstadoSala();

        await conexion.setRemoteDescription(
            new RTCSessionDescription(resultado.val().oferta)
        );

        await procesarCandidatosPendientes();

        recibirCandidatos(
            "salas/" + salaActual + "/candidatosCreador"
        );

        const respuesta = await conexion.createAnswer();
        await conexion.setLocalDescription(respuesta);

        await update(salaRef, {
            respuesta: {
                type: respuesta.type,
                sdp: respuesta.sdp
            }
        });

        estado.textContent = "Estado: Respuesta enviada. Conectando...";

    } catch (error) {
        console.error("Error al unirse a la sala:", error);
        estado.textContent = "No se pudo entrar a la sala: " + error.message;
    }
}


// Detener los escuchadores de Firebase
function detenerEscuchadores() {
    if (detenerRespuesta) {
        detenerRespuesta();
        detenerRespuesta = null;
    }

    if (detenerCandidatosPropios) {
        detenerCandidatosPropios();
        detenerCandidatosPropios = null;
    }

    if (detenerCandidatosRemotos) {
        detenerCandidatosRemotos();
        detenerCandidatosRemotos = null;
    }

    if (detenerEstado) {
        detenerEstado();
        detenerEstado = null;
    }
}


// Limpiar una conexión anterior antes de iniciar otra
async function limpiarConexionesAnteriores() {
    detenerEscuchadores();

    if (conexion) {
        conexion.close();
        conexion = null;
    }

    candidatosPendientes = [];
    respuestaProcesada = false;
}


// Limpiar los recursos de la llamada
async function limpiarLlamada(notificar) {
    if (cerrandoLlamada) return;

    cerrandoLlamada = true;

    try {
        if (notificar && salaActual) {
            await update(
                ref(database, "salas/" + salaActual),
                { estado: "cerrada" }
            );
        }

        detenerEscuchadores();

        if (conexion) {
            conexion.close();
            conexion = null;
        }

        if (flujoLocal) {
            flujoLocal.getTracks().forEach(pista => pista.stop());
            flujoLocal = null;
        }

        videoLocal.srcObject = null;
        videoRemoto.srcObject = null;

        candidatosPendientes = [];
        respuestaProcesada = false;
        salaActual = null;

        codigoGenerado.textContent = "";

    } catch (error) {
        console.error("Error al finalizar la llamada:", error);

    } finally {
        cerrandoLlamada = false;
    }
}


// Finalizar la llamada para ambos participantes
async function finalizarLlamada() {
    await limpiarLlamada(true);
    estado.textContent = "Estado: Llamada finalizada";
}


// Asignar las funciones a los botones
btnCamara.addEventListener("click", activarCamara);
btnCrear.addEventListener("click", crearSala);
btnUnirse.addEventListener("click", unirseSala);
btnFinalizar.addEventListener("click", finalizarLlamada);

