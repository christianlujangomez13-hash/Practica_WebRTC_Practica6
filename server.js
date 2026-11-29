
// Cargar las variables privadas del archivo .env
require("dotenv").config();

// Importar Express y CORS
const express = require("express");
const cors = require("cors");

// Crear el servidor y configurar el puerto
const app = express();
const PORT = process.env.PORT || 3000;

// Permitir solicitudes desde nuestra aplicación
app.use(cors({
    origin: [
        "http://127.0.0.1:5000",
        "http://localhost:5000",
        "https://webrtc-videocall-7cd8b.web.app"
    ],
    methods: ["GET"],
    allowedHeaders: ["Content-Type"]
}));

// Obtener los datos privados de Metered
const dominio = process.env.METERED_DOMAIN;
const secretKey = process.env.METERED_SECRET_KEY;

// Guardar temporalmente las credenciales generadas
let configuracionICE = null;
let fechaExpiracion = 0;

// Verificar que exista la configuración privada
if (!dominio || !secretKey) {
    console.error("Faltan las variables de configuración de Metered");
    process.exit(1);
}

// Crear credenciales TURN con duración de 48 horas
async function generarCredenciales() {
    const respuesta = await fetch(
        `https://${dominio}/api/v1/turn/credential?secretKey=${encodeURIComponent(secretKey)}`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                expiryInSeconds: 172800,
                label: "Videollamada-WebRTC"
            })
        }
    );

    if (!respuesta.ok) {
        const detalle = await respuesta.text();
        throw new Error("Error al crear credenciales: " + detalle);
    }

    return await respuesta.json();
}

// Obtener los servidores ICE de Metered
async function obtenerServidoresICE(apiKey) {
    const respuesta = await fetch(
        `https://${dominio}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`
    );

    if (!respuesta.ok) {
        const detalle = await respuesta.text();
        throw new Error("Error al obtener servidores ICE: " + detalle);
    }

    return await respuesta.json();
}

// Crear o reutilizar las credenciales temporales
async function obtenerConfiguracionICE() {
    if (configuracionICE && Date.now() < fechaExpiracion) {
        return configuracionICE;
    }

    const credencial = await generarCredenciales();

    if (!credencial.apiKey) {
        throw new Error("Metered no devolvió la clave de la credencial");
    }

    const servidoresICE = await obtenerServidoresICE(credencial.apiKey);

    if (!Array.isArray(servidoresICE) || servidoresICE.length === 0) {
        throw new Error("Metered no devolvió servidores ICE válidos");
    }

    configuracionICE = servidoresICE;
    fechaExpiracion = Date.now() + (172800 * 1000);

    console.log("Credenciales TURN generadas correctamente");

    return configuracionICE;
}

// Entregar la configuración ICE a la aplicación
app.get("/api/ice", async (req, res) => {
    try {
        const servidoresICE = await obtenerConfiguracionICE();

        res.json({
            duracion: 172800,
            iceServers: servidoresICE
        });

    } catch (error) {
        console.error("Error en la configuración TURN:", error.message);

        res.status(500).json({
            error: "No se pudo obtener la configuración TURN"
        });
    }
});

// Iniciar el servidor
app.listen(PORT, () => {
    console.log(`Servidor iniciado en el puerto ${PORT}`);
});
