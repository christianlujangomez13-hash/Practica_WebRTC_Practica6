
// Cargar las variables de entorno
require("dotenv").config();

// Importar Express y CORS
const express = require("express");
const cors = require("cors");

// Crear servidor
const app = express();
const PORT = process.env.PORT || 3000;

// Permitir solicitudes desde la aplicación
app.use(cors({
    origin: [
        "http://127.0.0.1:5000",
        "http://localhost:5000",
        "https://webrtc-videocall-7cd8b.web.app"
    ],
    methods: ["GET"],
    allowedHeaders: ["Content-Type"]
}));

// Obtener configuración de Metered
const dominio = process.env.METERED_DOMAIN;
const apiKey = process.env.METERED_CREDENTIAL_API_KEY;

// Comprobar configuración
if (!dominio || !apiKey) {
    console.error("Faltan variables de configuración de Metered");
    process.exit(1);
}

// Guardar temporalmente los servidores ICE
let configuracionICE = null;
let fechaExpiracion = 0;

// Obtener servidores ICE de la credencial existente
async function obtenerConfiguracionICE() {

    // Reutilizar configuración durante una hora
    if (configuracionICE && Date.now() < fechaExpiracion) {
        return configuracionICE;
    }

    const respuesta = await fetch(
        `https://${dominio}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`
    );

    if (!respuesta.ok) {
        const detalle = await respuesta.text();
        throw new Error("Error al consultar Metered: " + detalle);
    }

    const servidoresICE = await respuesta.json();

    if (!Array.isArray(servidoresICE) || servidoresICE.length === 0) {
        throw new Error("Metered no devolvió servidores ICE válidos");
    }

    configuracionICE = servidoresICE;
    fechaExpiracion = Date.now() + (60 * 60 * 1000);

    console.log("Configuración ICE obtenida correctamente");

    return configuracionICE;
}

// Entregar configuración ICE a la aplicación
app.get("/api/ice", async (req, res) => {
    try {
        const servidoresICE = await obtenerConfiguracionICE();

        res.json({
            duracion: 3600,
            iceServers: servidoresICE
        });

    } catch (error) {
        console.error("Error en la configuración TURN:", error.message);

        res.status(500).json({
            error: "No se pudo obtener la configuración TURN"
        });
    }
});

// Iniciar servidor
app.listen(PORT, () => {
    console.log(`Servidor iniciado en el puerto ${PORT}`);
});
