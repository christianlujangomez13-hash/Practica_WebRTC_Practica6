
// Importar Firebase y sus servicios
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
    getDatabase,
    ref,
    set,
    get,
    update,
    onValue,
    onChildAdded
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";

import {
    getAuth,
    signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";


// Configuración de Firebase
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


// Elementos de la interfaz
const videoLocal = document.getElementById("videoLocal");
const videoRemoto = document.getElementById("videoRemoto");

const nombreUsuario = document.getElementById("nombreUsuario");
const nombreLocal = document.getElementById("nombreLocal");
const nombreRemoto = document.getElementById("nombreRemoto");

const btnCamara = document.getElementById("btnCamara");
const btnCrear = document.getElementById("btnCrear");
const btnUnirse = document.getElementById("btnUnirse");
const btnFinalizar = document.getElementById("btnFinalizar");

const codigoSala = document.getElementById("codigoSala");
const codigoGenerado = document.getElementById("codigoGenerado");
const estado = document.getElementById("estado");


// Variables de la videollamada
let flujoLocal = null;
let conexion = null;
let salaActual = null;
let rolActual = null;

let candidatosPendientes = [];
let respuestaProcesada = false;
let cerrandoLlamada = false;

let detenerRespuesta = null;
let detenerCandidatosRemotos = null;
let detenerEstado = null;
let detenerNombres = null;


// Autenticación en Firebase
const autenticacionLista = signInAnonymously(auth)
    .then(() => {
        estado.textContent = "Estado: Conectado a Firebase";
    })
    .catch(error => {
        console.error("Error de autenticación:", error);
        estado.textContent = "Error de conexión con Firebase";
        throw error;
    });


// Obtener el nombre del participante
function obtenerNombre() {
    const nombre = nombreUsuario.value.trim();

    if (!nombre) {
        estado.textContent = "Escribe tu nombre para continuar";
        nombreUsuario.focus();
        return null;
    }

    return nombre.substring(0, 30);
}


// Mostrar el nombre local
function mostrarNombreLocal() {
    const nombre = obtenerNombre();

    if (nombre) {
        nombreLocal.textContent = nombre;
    }
}


// Actualizar el nombre mientras se escribe
nombreUsuario.addEventListener("input", () => {
    const nombre = nombreUsuario.value.trim();

    if (nombre) {
        nombreLocal.textContent = nombre.substring(0, 30);
    } else if (!flujoLocal) {
        nombreLocal.textContent = "Tu cámara";
    }
});


// Generar un código numérico de cinco dígitos
async function generarCodigoSala() {
    for (let intento = 0; intento < 20; intento++) {
        const codigo = String(
            Math.floor(10000 + Math.random() * 90000)
        );

        const salaRef = ref(database, "salas/" + codigo);
        const resultado = await get(salaRef);

        if (!resultado.exists()) {
            return codigo;
        }
    }

    throw new Error("No se pudo generar un código disponible");
}


// Activar cámara y micrófono
async function activarCamara() {
    try {
        if (!obtenerNombre()) return;

        if (flujoLocal) {
            mostrarNombreLocal();
            return;
        }

        flujoLocal = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true
        });

        videoLocal.srcObject = flujoLocal;
        mostrarNombreLocal();

        estado.textContent = "Estado: Cámara y micrófono activados";

    } catch (error) {
        console.error("Error al activar la cámara:", error);
        estado.textContent = "No se pudo activar la cámara o el micrófono";
    }
}


// Obtener configuración STUN y TURN desde Node.js
async function obtenerConfiguracionICE() {
    const respuesta = await fetch("http://localhost:3000/api/ice");

    if (!respuesta.ok) {
        throw new Error("No se pudo obtener la configuración TURN");
    }

    const configuracion = await respuesta.json();

    if (!configuracion.iceServers ||
        configuracion.iceServers.length === 0) {
        throw new Error("No se recibieron servidores ICE");
    }

    return configuracion.iceServers;
}


// Crear conexión WebRTC
async function crearConexion() {
    const servidoresICE = await obtenerConfiguracionICE();

    conexion = new RTCPeerConnection({
        iceServers: servidoresICE
    });

    flujoLocal.getTracks().forEach(pista => {
        conexion.addTrack(pista, flujoLocal);
    });

    conexion.ontrack = event => {
        videoRemoto.srcObject = event.streams[0];
        estado.textContent = "Estado: Recibiendo video y audio";
    };

    conexion.onconnectionstatechange = () => {
        if (!conexion) return;

        const estadoConexion = conexion.connectionState;

        if (estadoConexion === "connected") {
            estado.textContent = "Estado: Videollamada conectada";
        }

        if (estadoConexion === "disconnected") {
            estado.textContent = "Estado: Conexión interrumpida";
        }

        if (estadoConexion === "failed") {
            estado.textContent = "Estado: No se pudo establecer conexión";
        }
    };
}


// Enviar candidatos ICE
function configurarCandidatos(ruta) {
    conexion.onicecandidate = async event => {
        if (!event.candidate || !conexion) return;

        try {
            const candidatoRef = ref(database, ruta);
            const { push } = await import(
                "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js"
            );

            await set(push(candidatoRef), event.candidate.toJSON());

        } catch (error) {
            console.error("Error al enviar candidato ICE:", error);
        }
    };
}


// Agregar candidatos recibidos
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


// Procesar candidatos pendientes
async function procesarCandidatosPendientes() {
    while (candidatosPendientes.length > 0) {
        const candidato = candidatosPendientes.shift();
        await agregarCandidato(candidato);
    }
}


// Recibir candidatos ICE
function recibirCandidatos(ruta) {
    detenerCandidatosRemotos = onChildAdded(
        ref(database, ruta),
        async snapshot => {
            if (snapshot.exists()) {
                await agregarCandidato(snapshot.val());
            }
        }
    );
}


// Escuchar los nombres de los participantes
function escucharNombres() {
    detenerNombres = onValue(
        ref(database, "salas/" + salaActual),
        snapshot => {
            if (!snapshot.exists()) return;

            const datos = snapshot.val();

            if (rolActual === "creador") {
                actualizarNombreRemoto(datos.companeroNombre);
            }

            if (rolActual === "companero") {
                actualizarNombreRemoto(datos.creadorNombre);
            }
        }
    );
}


// Actualizar nombre remoto
function actualizarNombreRemoto(nombre) {
    nombreRemoto.textContent = nombre || "Esperando participante";
}


// Escuchar el estado de la sala
function escucharEstadoSala() {
    detenerEstado = onValue(
        ref(database, "salas/" + salaActual + "/estado"),
        async snapshot => {
            if (snapshot.val() === "cerrada" && !cerrandoLlamada) {
                await limpiarLlamada(false);
                estado.textContent = "Estado: El otro participante finalizó la llamada";
            }
        }
    );
}


// Crear una sala
async function crearSala() {
    try {
        await autenticacionLista;

        const nombre = obtenerNombre();
        if (!nombre) return;

        if (!flujoLocal) {
            await activarCamara();
        }

        if (!flujoLocal) return;

        await limpiarConexionesAnteriores();

        rolActual = "creador";

        nombreLocal.textContent = nombre;
        actualizarNombreRemoto("Esperando participante");

        estado.textContent = "Estado: Preparando conexión...";

        // Generar el código numérico de la sala
        salaActual = await generarCodigoSala();

        // Utilizar el mismo código como identificador en Firebase
        const salaRef = ref(database, "salas/" + salaActual);

        await set(salaRef, {
            creador: auth.currentUser.uid,
            creadorNombre: nombre,
            companero: "",
            companeroNombre: "",
            fecha: Date.now(),
            estado: "abierta"
        });

        // Mostrar el código generado
        codigoSala.value = salaActual;
        codigoGenerado.textContent = "Código de sala: " + salaActual;

        await crearConexion();

        configurarCandidatos(
            "salas/" + salaActual + "/candidatosCreador"
        );

        escucharEstadoSala();
        escucharNombres();

        const oferta = await conexion.createOffer();
        await conexion.setLocalDescription(oferta);

        await update(salaRef, {
            oferta: {
                type: oferta.type,
                sdp: oferta.sdp
            }
        });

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
                            "salas/" + salaActual + "/candidatosCompanero"
                        );

                        estado.textContent = "Estado: Conectando con el participante";

                    } catch (error) {
                        console.error("Error al recibir respuesta:", error);
                        estado.textContent = "Error al recibir la respuesta";
                    }
                }
            }
        );

        estado.textContent = "Estado: Sala creada. Comparte el código";

    } catch (error) {
        console.error("Error al crear sala:", error);
        estado.textContent = "No se pudo crear la sala: " + error.message;
    }
}


// Unirse a una sala
async function unirseSala() {
    try {
        await autenticacionLista;

        const nombre = obtenerNombre();
        if (!nombre) return;

        const codigo = codigoSala.value.trim();

        if (!codigo) {
            estado.textContent = "Escribe el código de la sala";
            return;
        }

        if (!flujoLocal) {
            await activarCamara();
        }

        if (!flujoLocal) return;

        await limpiarConexionesAnteriores();

        estado.textContent = "Estado: Buscando sala...";

        // Buscar la sala utilizando el código numérico
        const salaRef = ref(database, "salas/" + codigo);
        const resultado = await get(salaRef);

        if (!resultado.exists()) {
            estado.textContent = "La sala no existe";
            return;
        }

        const datos = resultado.val();

        if (!datos.oferta || datos.estado !== "abierta") {
            estado.textContent = "La sala no está disponible";
            return;
        }

        if (datos.creador === auth.currentUser.uid) {
            estado.textContent = "No puedes unirte a tu propia sala";
            return;
        }

        if (datos.companero) {
            estado.textContent = "La sala ya tiene dos participantes";
            return;
        }

        salaActual = codigo;
        rolActual = "companero";

        nombreLocal.textContent = nombre;
        actualizarNombreRemoto(datos.creadorNombre);

        // Registrar al segundo participante
        await update(salaRef, {
            companero: auth.currentUser.uid,
            companeroNombre: nombre
        });

        await crearConexion();

        configurarCandidatos(
            "salas/" + salaActual + "/candidatosCompanero"
        );

        escucharEstadoSala();
        escucharNombres();

        await conexion.setRemoteDescription(
            new RTCSessionDescription(datos.oferta)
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

        estado.textContent = "Estado: Conectando con el participante";

    } catch (error) {
        console.error("Error al unirse a la sala:", error);
        estado.textContent = "No se pudo unir a la sala: " + error.message;
    }
}


// Detener escuchadores de Firebase
function detenerEscuchadores() {
    if (detenerRespuesta) {
        detenerRespuesta();
        detenerRespuesta = null;
    }

    if (detenerCandidatosRemotos) {
        detenerCandidatosRemotos();
        detenerCandidatosRemotos = null;
    }

    if (detenerEstado) {
        detenerEstado();
        detenerEstado = null;
    }

    if (detenerNombres) {
        detenerNombres();
        detenerNombres = null;
    }
}


// Limpiar conexiones anteriores
async function limpiarConexionesAnteriores() {
    detenerEscuchadores();

    if (conexion) {
        conexion.close();
        conexion = null;
    }

    candidatosPendientes = [];
    respuestaProcesada = false;
}


// Finalizar llamada y liberar recursos
async function limpiarLlamada(notificar = true) {
    if (cerrandoLlamada) return;

    cerrandoLlamada = true;

    const sala = salaActual;

    try {
        if (notificar && sala) {
            await update(ref(database, "salas/" + sala), {
                estado: "cerrada"
            });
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
        rolActual = null;

        codigoGenerado.textContent = "";
        nombreLocal.textContent = "Tu cámara";
        actualizarNombreRemoto("Esperando participante");

        estado.textContent = "Estado: Llamada finalizada";

    } catch (error) {
        console.error("Error al finalizar la llamada:", error);

    } finally {
        cerrandoLlamada = false;
    }
}


// Finalizar llamada
async function finalizarLlamada() {
    await limpiarLlamada(true);
}


// Asignar funciones a los botones
btnCamara.addEventListener("click", activarCamara);
btnCrear.addEventListener("click", crearSala);
btnUnirse.addEventListener("click", unirseSala);
btnFinalizar.addEventListener("click", finalizarLlamada);
