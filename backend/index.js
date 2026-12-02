const express = require("express");
const mysql = require("mysql2/promise");
const bcrypt = require("bcrypt");
const session = require("express-session");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

// ======================================
// 1. CONFIGURATION
// ======================================

require("dotenv").config({
    path: path.join(__dirname, ".env")
});

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET introuvable dans le fichier .env");
}

const site = path.join(__dirname, "..");

const uploadDir = path.join(__dirname, "uploads");
const backupDir = path.join(__dirname, "sauvegardes");

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

const QUOTA_STOCKAGE = 1024 * 1024 * 1024 * 1024; // 1 To
const LIMITE_FICHIER = 10 * 1024 * 1024;

// ======================================
// 2. CONNEXION MYSQL
// ======================================

const db = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: Number(process.env.DB_PORT) || 3306,
    waitForConnections: true,
    connectionLimit: 10
});

// ======================================
// 3. MIDDLEWARES
// ======================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: false,
        maxAge: 60 * 60 * 1000
    }
}));

function verifierConnexion(req, res, next) {
    if (!req.session || !req.session.user) {
        return res.status(401).json({
            success: false,
            message: "Vous devez être connecté."
        });
    }

    next();
}

function verifierAdministrateur(req, res, next) {
    if (!req.session || !req.session.user) {
        if (req.path.startsWith("/api/")) {
            return res.status(401).json({
                success: false,
                message: "Votre session a expiré. Connectez-vous à nouveau."
            });
        }
        return res.redirect("/connexion.html");
    }

    const role = String(req.session.user.role || "").toLowerCase();

    if (role !== "admin") {
        if (req.path.startsWith("/api/")) {
            return res.status(403).json({
                success: false,
                message: "Accès réservé à l'administrateur."
            });
        }
        return res.status(403).send(`
            <h2>Accès refusé</h2>
            <p>Cette page est réservée aux administrateurs.</p>
            <a href="/dashboard.html">Retour au tableau de bord</a>
        `);
    }

    next();
}

// ======================================
// 4. JOURNAL DES ACTIVITÉS
// ======================================

async function enregistrerActivite(utilisateurId, action, description) {
    try {
        await db.execute(
            `INSERT INTO journal_activites
            (utilisateur_id, action, description)
            VALUES (?, ?, ?)`,
            [utilisateurId, action, description]
        );

    } catch (error) {
        console.error("ERREUR JOURNAL ACTIVITÉS :", error.message);
    }
}

// ======================================
// 5. CONFIGURATION MULTER
// ======================================

const typesAutorises = {
    ".pdf": ["application/pdf"],
    ".jpg": ["image/jpeg"],
    ".jpeg": ["image/jpeg"],
    ".png": ["image/png"],
    ".webp": ["image/webp"],
    ".doc": ["application/msword"],
    ".docx": [
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ],
    ".xls": ["application/vnd.ms-excel"],
    ".xlsx": [
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ],
    ".ppt": ["application/vnd.ms-powerpoint"],
    ".pptx": [
        "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ],
    ".txt": ["text/plain"],
    ".csv": ["text/csv", "application/vnd.ms-excel"],
    ".zip": ["application/zip", "application/x-zip-compressed"]
};

const stockage = multer.diskStorage({
    destination: (req, file, callback) => {
        callback(null, uploadDir);
    },

    filename: (req, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();
        const nomUnique = crypto.randomUUID() + extension;

        callback(null, nomUnique);
    }
});

const upload = multer({
    storage: stockage,

    limits: {
        fileSize: LIMITE_FICHIER,
        files: 1
    },

    fileFilter: (req, file, callback) => {
        const extension = path.extname(file.originalname).toLowerCase();
        const mimes = typesAutorises[extension];

        if (!mimes || !mimes.includes(file.mimetype)) {
            return callback(
                new Error(
                    "Type de fichier non autorisé. Utilisez PDF, JPG, PNG, DOCX, XLSX, PPTX, TXT, CSV ou ZIP."
                )
            );
        }

        callback(null, true);
    }
});
// ======================================
// 6. ACCÈS AUX FICHIERS DU SITE
// ======================================

app.get("/style.css", (req, res) => {
    res.sendFile(path.join(site, "style.css"));
});

app.get("/connexion.js", (req, res) => {
    res.sendFile(path.join(site, "connexion.js"));
});

app.use("/js", express.static(path.join(site, "js")));
app.use("/images", express.static(path.join(site, "images")));
app.use("/css", express.static(path.join(site, "css")));

// ======================================
// 7. PAGES DU SITE
// ======================================

app.get("/", (req, res) => {
    res.sendFile(path.join(site, "index.html"));
});

app.get("/connexion.html", (req, res) => {
    res.sendFile(path.join(site, "connexion.html"));
});

app.get("/dashboard.html", (req, res) => {
    if (!req.session || !req.session.user) {
        return res.redirect("/connexion.html");
    }

    res.sendFile(path.join(site, "dashboard.html"));
});

app.get("/admin.html", verifierAdministrateur, (req, res) => {
    res.sendFile(path.join(site, "admin.html"));
});

// ======================================
// 8. TEST MYSQL
// ======================================

app.get("/api/test-db", async (req, res) => {
    try {
        await db.query("SELECT 1");

        res.json({
            success: true,
            message: "Connexion MySQL réussie."
        });

    } catch (error) {
        console.error("ERREUR MYSQL :", error);

        res.status(500).json({
            success: false,
            message: "Erreur de connexion à MySQL."
        });
    }
});

// ======================================
// 9. INSCRIPTION PME
// ======================================

app.post("/api/auth/register", async (req, res) => {
    let connection;

    try {
        const {
            entreprise,
            responsable,
            email,
            password
        } = req.body || {};

        if (
            typeof entreprise !== "string" ||
            typeof responsable !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string" ||
            !entreprise.trim() ||
            !responsable.trim() ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Tous les champs sont obligatoires."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Le mot de passe doit contenir au moins 8 caractères."
            });
        }

        const emailNormalise = email.trim().toLowerCase();

        const [existing] = await db.execute(
            "SELECT id FROM utilisateurs WHERE email = ?",
            [emailNormalise]
        );

        if (existing.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Cette adresse e-mail est déjà utilisée."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        // Début de la transaction
        connection = await db.getConnection();
        await connection.beginTransaction();

        // 1. Création de l'entreprise
        const [entrepriseResult] = await connection.execute(
            `INSERT INTO entreprises (nom)
             VALUES (?)`,
            [entreprise.trim()]
        );

        const entrepriseId = entrepriseResult.insertId;

        // 2. Création du compte responsable
        const [userResult] = await connection.execute(
            `INSERT INTO utilisateurs
            (entreprise, responsable, email, mot_de_passe, role, entreprise_id)
            VALUES (?, ?, ?, ?, 'responsable', ?)`,
            [
                entreprise.trim(),
                responsable.trim(),
                emailNormalise,
                hashedPassword,
                entrepriseId
            ]
        );

        // 3. Association du responsable à l'entreprise
        await connection.execute(
            `UPDATE entreprises
             SET responsable_id = ?
             WHERE id = ?`,
            [userResult.insertId, entrepriseId]
        );

        await connection.commit();

        res.status(201).json({
            success: true,
            message: "Votre entreprise et votre compte responsable ont été créés avec succès.",
            entreprise_id: entrepriseId,
            responsable_id: userResult.insertId
        });

    } catch (error) {
        if (connection) {
            await connection.rollback();
        }

        console.error("ERREUR INSCRIPTION :", error);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Cette adresse e-mail est déjà utilisée."
            });
        }

        res.status(500).json({
            success: false,
            message: "Erreur lors de l'inscription."
        });

    } finally {
        if (connection) {
            connection.release();
        }
    }
});
// ======================================
// 10. CONNEXION PME
// ======================================

app.post("/api/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body || {};

        if (
            typeof email !== "string" ||
            typeof password !== "string" ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Veuillez saisir votre e-mail et votre mot de passe."
            });
        }

        const emailNormalise = email.trim().toLowerCase();

        const [users] = await db.execute(
            "SELECT * FROM utilisateurs WHERE email = ?",
            [emailNormalise]
        );

        if (users.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Identifiants incorrects."
            });
        }

        const user = users[0];

        if (
            typeof user.mot_de_passe !== "string" ||
            !user.mot_de_passe
        ) {
            return res.status(500).json({
                success: false,
                message: "Le mot de passe enregistré est invalide."
            });
        }

        const passwordValid = await bcrypt.compare(
            password,
            user.mot_de_passe
        );

        if (!passwordValid) {
            return res.status(401).json({
                success: false,
                message: "Identifiants incorrects."
            });
        }

        await new Promise((resolve, reject) => {
            req.session.regenerate(error => {
                if (error) return reject(error);
                resolve();
            });
        });

        req.session.user = {
            id: user.id,
            entreprise_id: user.entreprise_id,
            entreprise: user.entreprise,
            responsable: user.responsable,
            email: user.email,
            role: user.role
        };

        await new Promise((resolve, reject) => {
            req.session.save(error => {
                if (error) return reject(error);
                resolve();
            });
        });

        await enregistrerActivite(
            user.id,
            "Connexion",
            "Connexion réussie à la plateforme."
        );

        console.log("CONNEXION RÉUSSIE :", user.email);

        res.json({
            success: true,
            message: "Connexion réussie.",
            user: req.session.user,
            redirect: user.role === "admin"
                ? "admin.html"
                : "dashboard.html"
        });

    } catch (error) {
        console.error("ERREUR CONNEXION :", error);

        res.status(500).json({
            success: false,
            message: "Erreur lors de la connexion."
        });
    }
});


// ======================================
// 10.1 AJOUTER UN EMPLOYÉ
// ======================================

app.post("/api/employes", async (req, res) => {
    try {
        // Vérifier la connexion
        if (!req.session.user) {
            return res.status(401).json({
                success: false,
                message: "Vous devez être connecté."
            });
        }

        // Seul le responsable peut ajouter des employés
        if (req.session.user.role !== "responsable") {
            return res.status(403).json({
                success: false,
                message: "Seul le responsable peut ajouter des employés."
            });
        }

        const { nom, email, password } = req.body || {};

        if (
            typeof nom !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string" ||
            !nom.trim() ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Tous les champs sont obligatoires."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Le mot de passe doit contenir au moins 8 caractères."
            });
        }

        const emailNormalise = email.trim().toLowerCase();

        const [existing] = await db.execute(
            "SELECT id FROM utilisateurs WHERE email = ?",
            [emailNormalise]
        );

        if (existing.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Cette adresse e-mail est déjà utilisée."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const [result] = await db.execute(
            `INSERT INTO utilisateurs
            (entreprise, responsable, email, mot_de_passe, role, entreprise_id)
            VALUES (?, ?, ?, ?, 'employe', ?)`,
            [
                req.session.user.entreprise,
                nom.trim(),
                emailNormalise,
                hashedPassword,
                req.session.user.entreprise_id
            ]
        );

        res.status(201).json({
            success: true,
            message: "Employé ajouté avec succès.",
            employe_id: result.insertId
        });

    } catch (error) {
        console.error("ERREUR AJOUT EMPLOYÉ :", error);

        res.status(500).json({
            success: false,
            message: "Erreur lors de l'ajout de l'employé."
        });
    }
});
// ======================================
// 10.2. LISTE DES EMPLOYÉS
// ======================================

app.get("/api/employes", async (req, res) => {
    try {
        if (!req.session.user) {
            return res.status(401).json({
                success: false,
                message: "Vous devez être connecté."
            });
        }

        if (req.session.user.role !== "responsable") {
            return res.status(403).json({
                success: false,
                message: "Accès réservé au responsable."
            });
        }

        const [employes] = await db.execute(
            `SELECT id, responsable AS nom, email, date_creation
             FROM utilisateurs
             WHERE entreprise_id = ?
             AND role = 'employe'
             ORDER BY id DESC`,
            [req.session.user.entreprise_id]
        );

        res.json({
            success: true,
            employes
        });

    } catch (error) {
        console.error("ERREUR LISTE EMPLOYÉS :", error);

        res.status(500).json({
            success: false,
            message: "Impossible de charger les employés."
        });
    }
});


// ======================================
// 11. UTILISATEUR CONNECTÉ
// ======================================

app.get("/api/auth/me", (req, res) => {
    if (!req.session || !req.session.user) {
        return res.status(401).json({
            success: false,
            message: "Vous n'êtes pas connecté."
        });
    }

    res.json({
        success: true,
        user: req.session.user
    });
});


// ======================================
// 12. ENVOYER UN FICHIER
// ======================================

app.post(
    "/api/fichiers/upload",
    verifierConnexion,

    (req, res, next) => {
        upload.single("fichier")(req, res, error => {
            if (error) {
                console.error("ERREUR MULTER :", error);

                if (error instanceof multer.MulterError) {
                    if (error.code === "LIMIT_FILE_SIZE") {
                        return res.status(413).json({
                            success: false,
                            message: "Le fichier dépasse la limite de 10 Mo."
                        });
                    }

                    if (error.code === "LIMIT_UNEXPECTED_FILE") {
                        return res.status(400).json({
                            success: false,
                            message: "Le champ attendu est fichier."
                        });
                    }

                    return res.status(400).json({
                        success: false,
                        message: "Erreur de réception : " + error.message
                    });
                }

                return res.status(400).json({
                    success: false,
                    message: error.message || "Type de fichier non autorisé."
                });
            }

            next();
        });
    },

    async (req, res) => {
        let cheminFichier = null;

        try {
            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    message: "Aucun fichier reçu."
                });
            }

            cheminFichier = req.file.path;

            const utilisateurId = req.session.user.id;

            const [resultat] = await db.execute(
                `SELECT COALESCE(SUM(taille), 0) AS utilise
                 FROM fichiers
                 WHERE utilisateur_id = ?`,
                [utilisateurId]
            );

            const espaceUtilise = Number(resultat[0].utilise);
            const nouvelleTaille = req.file.size;

            if (espaceUtilise + nouvelleTaille > QUOTA_STOCKAGE) {
                const espaceRestant = Math.max(
                    0,
                    QUOTA_STOCKAGE - espaceUtilise
                );

                await fs.promises.unlink(cheminFichier);
                cheminFichier = null;

                return res.status(413).json({
                    success: false,
                    message: "Espace de stockage insuffisant. Limite de 1 To.",
                    espaceRestant
                });
            }

            const nomOriginal = path.basename(req.file.originalname)
                .replace(/[\u0000-\u001f\u007f]/g, "_")
                .slice(0, 255);

            const nomStockage = req.file.filename;
            const chemin = path.join("uploads", nomStockage);

            const [insertion] = await db.execute(
                `INSERT INTO fichiers
                (utilisateur_id, nom_fichier, nom_stockage, chemin_fichier, taille)
                VALUES (?, ?, ?, ?, ?)`,
                [
                    utilisateurId,
                    nomOriginal,
                    nomStockage,
                    chemin,
                    nouvelleTaille
                ]
            );

            await enregistrerActivite(
                utilisateurId,
                "Envoi de fichier",
                `Fichier envoyé : ${nomOriginal}`
            );

            await creerNotification(
                utilisateurId,
                "Nouveau fichier ajouté",
                `Votre fichier "${nomOriginal}" a été ajouté avec succès.`,
                "success"
            );

            cheminFichier = null;

            const pourcentageStockage =
                ((espaceUtilise + nouvelleTaille) / QUOTA_STOCKAGE) * 100;

            if (pourcentageStockage >= 80) {
                await creerNotification(
                    utilisateurId,
                    "Stockage presque plein",
                    `Attention ! Votre espace de stockage est utilisé à ${pourcentageStockage.toFixed(1)} %.`,
                    "warning"
                );
            }

            res.status(201).json({
                success: true,
                message: "Fichier envoyé avec succès.",
                fichier: {
                    id: insertion.insertId,
                    nom: nomOriginal,
                    taille: nouvelleTaille
                }
            });

        } catch (error) {
            console.error("ERREUR ENVOI FICHIER :", error);

            if (cheminFichier) {
                await fs.promises.unlink(cheminFichier).catch(() => {});
            }

            res.status(500).json({
                success: false,
                message: "Erreur lors de l'envoi du fichier."
            });
        }
    }
);
// ======================================
// 13. AFFICHER LES FICHIERS
// ======================================

app.get("/api/fichiers", verifierConnexion, async (req, res) => {
    try {
        const utilisateurId = req.session.user.id;

        const [fichiers] = await db.execute(
            `SELECT id, nom_fichier, taille, date_envoi
             FROM fichiers
             WHERE utilisateur_id = ?
             ORDER BY date_envoi DESC`,
            [utilisateurId]
        );

        res.json({
            success: true,
            fichiers
        });

    } catch (error) {
        console.error("ERREUR LISTE FICHIERS :", error);

        res.status(500).json({
            success: false,
            message: "Impossible de récupérer les fichiers."
        });
    }
});


// ======================================
// 14. ESPACE DE STOCKAGE
// ======================================

app.get("/api/stockage", verifierConnexion, async (req, res) => {
    try {
        const utilisateurId = req.session.user.id;

        const [resultat] = await db.execute(
            `SELECT COALESCE(SUM(taille), 0) AS utilise
             FROM fichiers
             WHERE utilisateur_id = ?`,
            [utilisateurId]
        );

        const utilise = Number(resultat[0].utilise);
        const restant = Math.max(0, QUOTA_STOCKAGE - utilise);

        const pourcentage = Math.min(
            100,
            (utilise / QUOTA_STOCKAGE) * 100
        );

        res.json({
            success: true,
            stockage: {
                limite: QUOTA_STOCKAGE,
                utilise,
                restant,
                pourcentage: Number(pourcentage.toFixed(2)),
                limiteTo: 1
            }
        });

    } catch (error) {
        console.error("ERREUR STOCKAGE :", error);

        res.status(500).json({
            success: false,
            message: "Impossible de récupérer les informations de stockage."
        });
    }
});


// ======================================
// 15. GESTION DES SERVICES CLOUD
// ======================================

// Afficher les services

app.get("/api/services", verifierConnexion, async (req, res) => {
    try {
        const utilisateurId = req.session.user.id;

        const [services] = await db.execute(
            `SELECT s.id, s.nom, s.description, s.icone,
             CASE WHEN a.id IS NULL THEN 0 ELSE 1 END
             AS active_par_entreprise
             FROM services_cloud s
             LEFT JOIN abonnements_services a
             ON a.service_id = s.id
             AND a.utilisateur_id = ?
             AND a.statut = 'actif'
             WHERE s.actif = 1
             ORDER BY s.id ASC`,
            [utilisateurId]
        );

        res.json({
            success: true,
            services
        });

    } catch (error) {
        console.error("ERREUR SERVICES :", error);

        res.status(500).json({
            success: false,
            message: "Impossible de récupérer les services Cloud."
        });
    }
});


// Activer un service

app.post("/api/services/:id/activer", verifierConnexion, async (req, res) => {
    try {
        const utilisateurId = req.session.user.id;
        const serviceId = Number(req.params.id);

        if (!Number.isInteger(serviceId) || serviceId <= 0) {
            return res.status(400).json({
                success: false,
                message: "Identifiant de service invalide."
            });
        }

        const [services] = await db.execute(
            "SELECT id, nom FROM services_cloud WHERE id = ? AND actif = 1",
            [serviceId]
        );

        if (services.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Service Cloud introuvable ou indisponible."
            });
        }

        const [existants] = await db.execute(
            `SELECT id FROM abonnements_services
             WHERE utilisateur_id = ?
             AND service_id = ?
             AND statut = 'actif'`,
            [utilisateurId, serviceId]
        );

        if (existants.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Ce service est déjà activé."
            });
        }

        const [anciens] = await db.execute(
            `SELECT id FROM abonnements_services
             WHERE utilisateur_id = ? AND service_id = ?`,
            [utilisateurId, serviceId]
        );

        if (anciens.length > 0) {
            await db.execute(
                `UPDATE abonnements_services
                 SET statut = 'actif',
                 date_activation = CURRENT_TIMESTAMP
                 WHERE utilisateur_id = ? AND service_id = ?`,
                [utilisateurId, serviceId]
            );
        } else {
            await db.execute(
                `INSERT INTO abonnements_services
                 (utilisateur_id, service_id, statut)
                 VALUES (?, ?, 'actif')`,
                [utilisateurId, serviceId]
            );
        }

        await enregistrerActivite(
            utilisateurId,
            "Activation de service",
            `Service activé : ${services[0].nom}`
        );
        await creerNotification(
            utilisateurId,
            "Service Cloud activé",
            `Le service ${services[0].nom} a été activé.`,
            "success"
        );

        res.json({
            success: true,
            message: "Service Cloud activé avec succès."
        });

    } catch (error) {
        console.error("ERREUR ACTIVATION :", error);

        res.status(500).json({
            success: false,
            message: "Erreur lors de l'activation du service."
        });
    }
});


// Désactiver un service

app.delete(
    "/api/services/:id/desactiver",
    verifierConnexion,
    async (req, res) => {
        try {
            const utilisateurId = req.session.user.id;
            const serviceId = Number(req.params.id);

            if (!Number.isInteger(serviceId) || serviceId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant de service invalide."
                });
            }

            const [services] = await db.execute(
                `SELECT s.nom
                 FROM abonnements_services a
                 INNER JOIN services_cloud s ON s.id = a.service_id
                 WHERE a.utilisateur_id = ?
                 AND a.service_id = ?
                 AND a.statut = 'actif'`,
                [utilisateurId, serviceId]
            );

            if (services.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Ce service n'est pas activé."
                });
            }

            await db.execute(
                `UPDATE abonnements_services
                 SET statut = 'suspendu'
                 WHERE utilisateur_id = ?
                 AND service_id = ?
                 AND statut = 'actif'`,
                [utilisateurId, serviceId]
            );

            await enregistrerActivite(
                utilisateurId,
                "Désactivation de service",
                `Service désactivé : ${services[0].nom}`
            );
            await creerNotification(
                utilisateurId,
                "Service Cloud désactivé",
                `Le service ${services[0].nom} a été désactivé.`,
                "info"
            );

            res.json({
                success: true,
                message: "Service Cloud désactivé avec succès."
            });

        } catch (error) {
            console.error("ERREUR DÉSACTIVATION :", error);

            res.status(500).json({
                success: false,
                message: "Erreur lors de la désactivation du service."
            });
        }
    }
);


// Services actifs

app.get("/api/services/actifs", verifierConnexion, async (req, res) => {
    try {
        const utilisateurId = req.session.user.id;

        const [services] = await db.execute(
            `SELECT s.id, s.nom, s.description, s.icone,
             a.date_activation
             FROM abonnements_services a
             INNER JOIN services_cloud s ON s.id = a.service_id
             WHERE a.utilisateur_id = ?
             AND a.statut = 'actif'
             ORDER BY a.date_activation DESC`,
            [utilisateurId]
        );

        res.json({
            success: true,
            services
        });

    } catch (error) {
        console.error("ERREUR SERVICES ACTIFS :", error);

        res.status(500).json({
            success: false,
            message: "Impossible de récupérer les services activés."
        });
    }
});
// ======================================
// 16. TÉLÉCHARGER UN FICHIER
// ======================================

app.get(
    "/api/fichiers/:id/download",
    verifierConnexion,
    async (req, res) => {
        try {
            const utilisateurId = req.session.user.id;
            const fichierId = Number(req.params.id);

            if (!Number.isInteger(fichierId) || fichierId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant de fichier invalide."
                });
            }

            const [rows] = await db.execute(
                `SELECT nom_fichier, nom_stockage
                 FROM fichiers
                 WHERE id = ? AND utilisateur_id = ?`,
                [fichierId, utilisateurId]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Fichier introuvable."
                });
            }

            const fichier = rows[0];

            const chemin = path.join(
                uploadDir,
                path.basename(fichier.nom_stockage)
            );

            if (!fs.existsSync(chemin)) {
                return res.status(404).json({
                    success: false,
                    message: "Le fichier est absent du stockage."
                });
            }

            res.download(chemin, fichier.nom_fichier, async error => {
                if (error) {
                    console.error("ERREUR ENVOI TÉLÉCHARGEMENT :", error);
                    return;
                }

                await enregistrerActivite(
                    utilisateurId,
                    "Téléchargement",
                    `Fichier téléchargé : ${fichier.nom_fichier}`
                );
            });

        } catch (error) {
            console.error("ERREUR TÉLÉCHARGEMENT :", error);

            if (!res.headersSent) {
                res.status(500).json({
                    success: false,
                    message: "Erreur lors du téléchargement."
                });
            }
        }
    }
);


// ======================================
// 17. SUPPRIMER UN FICHIER
// ======================================

app.delete(
    "/api/fichiers/:id",
    verifierConnexion,
    async (req, res) => {
        try {
            const utilisateurId = req.session.user.id;
            const fichierId = Number(req.params.id);

            if (!Number.isInteger(fichierId) || fichierId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant de fichier invalide."
                });
            }

            const [rows] = await db.execute(
                `SELECT nom_fichier, nom_stockage
                 FROM fichiers
                 WHERE id = ? AND utilisateur_id = ?`,
                [fichierId, utilisateurId]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Fichier introuvable."
                });
            }

            const fichier = rows[0];

            const chemin = path.join(
                uploadDir,
                path.basename(fichier.nom_stockage)
            );

            if (fs.existsSync(chemin)) {
                await fs.promises.unlink(chemin);
            }

            await db.execute(
                `DELETE FROM fichiers
                 WHERE id = ? AND utilisateur_id = ?`,
                [fichierId, utilisateurId]
            );

            await enregistrerActivite(
                utilisateurId,
                "Suppression",
                `Fichier supprimé : ${fichier.nom_fichier}`
            );

            res.json({
                success: true,
                message: "Fichier supprimé avec succès."
            });

        } catch (error) {
            console.error("ERREUR SUPPRESSION :", error);

            res.status(500).json({
                success: false,
                message: "Erreur lors de la suppression du fichier."
            });
        }
    }
);
// ======================================
// 18. CRÉER UNE NOTIFICATION
// ======================================

async function creerNotification(utilisateurId, titre, message, type = "info") {
    try {
        await db.execute(
            `INSERT INTO notifications
            (utilisateur_id, titre, message, type)
            VALUES (?, ?, ?, ?)`,
            [utilisateurId, titre, message, type]
        );
    } catch (error) {
        console.error("ERREUR NOTIFICATION :", error.message);
    }
}


// ======================================
// 19. AFFICHER LES NOTIFICATIONS
// ======================================

app.get("/api/notifications", verifierConnexion, async (req, res) => {
    try {
        const [notifications] = await db.execute(
            `SELECT id, titre, message, type, date_creation, lu
             FROM notifications
             WHERE utilisateur_id = ?
             ORDER BY date_creation DESC
             LIMIT 50`,
            [req.session.user.id]
        );

        res.json({
            success: true,
            notifications
        });

    } catch (error) {
        console.error("ERREUR NOTIFICATIONS :", error);

        res.status(500).json({
            success: false,
            message: "Impossible de charger les notifications."
        });
    }
});


// Nombre de notifications non lues pour le badge du tableau de bord.
app.get("/api/notifications/non-lues", verifierConnexion, async (req, res) => {
    try {
        const [resultat] = await db.execute(
            `SELECT COUNT(*) AS total
             FROM notifications
             WHERE utilisateur_id = ? AND lu = 0`,
            [req.session.user.id]
        );

        res.json({
            success: true,
            total: Number(resultat[0].total)
        });
    } catch (error) {
        console.error("ERREUR COMPTEUR NOTIFICATIONS :", error);
        res.status(500).json({
            success: false,
            message: "Impossible de compter les notifications non lues.",
            total: 0
        });
    }
});


// ======================================
// 20. MARQUER UNE NOTIFICATION COMME LUE
// ======================================

app.put(
    "/api/notifications/:id/lire",
    verifierConnexion,
    async (req, res) => {
        try {
            const notificationId = Number(req.params.id);

            if (!Number.isInteger(notificationId) || notificationId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant invalide."
                });
            }

            const [result] = await db.execute(
                `UPDATE notifications
                 SET lu = 1
                 WHERE id = ? AND utilisateur_id = ?`,
                [notificationId, req.session.user.id]
            );

            if (result.affectedRows === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Notification introuvable."
                });
            }

            res.json({
                success: true,
                message: "Notification marquée comme lue."
            });

        } catch (error) {
            console.error("ERREUR NOTIFICATION :", error);

            res.status(500).json({
                success: false,
                message: "Erreur lors de la modification."
            });
        }
    }
);


// ======================================
// 21. CRÉER UNE SAUVEGARDE
// ======================================

app.post(
    "/api/sauvegardes",
    verifierConnexion,
    async (req, res) => {
        let cheminSauvegarde = null;

        try {
            const utilisateurId = req.session.user.id;

            const [fichiers] = await db.execute(
                `SELECT id, nom_fichier, nom_stockage, chemin_fichier, taille, date_envoi
                 FROM fichiers
                 WHERE utilisateur_id = ?
                 ORDER BY id ASC`,
                [utilisateurId]
            );

            if (fichiers.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Aucun fichier à sauvegarder. Ajoutez d'abord un fichier."
                });
            }

            // Vérifier la présence réelle des fichiers avant de créer la sauvegarde.
            const fichiersSauvegardes = [];
            for (const fichier of fichiers) {
                const nomStockage = path.basename(fichier.nom_stockage);
                const cheminSource = path.join(uploadDir, nomStockage);

                if (!fs.existsSync(cheminSource)) {
                    throw new Error(`Le fichier ${fichier.nom_fichier} est introuvable sur le serveur.`);
                }

                fichiersSauvegardes.push({
                    id: fichier.id,
                    nom_fichier: fichier.nom_fichier,
                    nom_stockage: nomStockage,
                    taille: Number(fichier.taille),
                    date_envoi: fichier.date_envoi
                });
            }

            const tailleTotale = fichiersSauvegardes.reduce(
                (total, fichier) => total + Number(fichier.taille || 0), 0
            );

            const nomSauvegarde =
                "sauvegarde_" + utilisateurId + "_" + Date.now();

            cheminSauvegarde = path.join(backupDir, nomSauvegarde);
            await fs.promises.mkdir(cheminSauvegarde, { recursive: true });

            // Copier les vrais fichiers dans un dossier dédié à cette sauvegarde.
            for (const fichier of fichiersSauvegardes) {
                const source = path.join(uploadDir, path.basename(fichier.nom_stockage));
                const destination = path.join(cheminSauvegarde, path.basename(fichier.nom_stockage));
                await fs.promises.copyFile(source, destination);
            }

            const contenu = {
                utilisateur_id: utilisateurId,
                entreprise: req.session.user.entreprise,
                date_sauvegarde: new Date().toISOString(),
                nombre_fichiers: fichiersSauvegardes.length,
                taille_totale: tailleTotale,
                fichiers: fichiersSauvegardes
            };

            // Le manifeste permet de retrouver les fichiers copiés dans le dossier.
            await fs.promises.writeFile(
                path.join(cheminSauvegarde, "manifest.json"),
                JSON.stringify(contenu, null, 2),
                "utf8"
            );

            // La table réelle contient taille_totale, statut et date_sauvegarde,
            // mais ne contient pas de colonne chemin_fichier.
            const [insertion] = await db.execute(
                `INSERT INTO sauvegardes
                 (utilisateur_id, nom_sauvegarde, nombre_fichiers, taille_totale, statut)
                 VALUES (?, ?, ?, ?, 'réussie')`,
                [
                    utilisateurId,
                    nomSauvegarde,
                    fichiersSauvegardes.length,
                    tailleTotale
                ]
            );

            await enregistrerActivite(
                utilisateurId,
                "Sauvegarde",
                `Sauvegarde créée : ${fichiersSauvegardes.length} fichier(s).`
            );

            await creerNotification(
                utilisateurId,
                "Sauvegarde terminée",
                `Votre sauvegarde contient ${fichiersSauvegardes.length} fichier(s).`,
                "success"
            );

            res.status(201).json({
                success: true,
                message: "Sauvegarde créée avec succès.",
                id: insertion.insertId,
                sauvegarde: nomSauvegarde,
                nombre_fichiers: fichiersSauvegardes.length,
                taille_totale: tailleTotale
            });

        } catch (error) {
            if (cheminSauvegarde && fs.existsSync(cheminSauvegarde)) {
                try { await fs.promises.rm(cheminSauvegarde, { recursive: true, force: true }); } catch (suppressionError) {
                    console.error("Nettoyage sauvegarde impossible :", suppressionError.message);
                }
            }

            console.error("ERREUR SAUVEGARDE :", error);
            res.status(500).json({
                success: false,
                message: error.message || "Erreur lors de la création de la sauvegarde."
            });
        }
    }
);


// ======================================
// 22. AFFICHER LES SAUVEGARDES
// ======================================

app.get(
    "/api/sauvegardes",
    verifierConnexion,
    async (req, res) => {
        try {
            const [sauvegardes] = await db.execute(
                `SELECT id, nom_sauvegarde, nombre_fichiers, taille_totale,
                        statut, date_sauvegarde
                 FROM sauvegardes
                 WHERE utilisateur_id = ?
                 ORDER BY date_sauvegarde DESC`,
                [req.session.user.id]
            );

            res.json({
                success: true,
                sauvegardes
            });

        } catch (error) {
            console.error("ERREUR LISTE SAUVEGARDES :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de charger les sauvegardes."
            });
        }
    }
);


// ======================================
// 23. TÉLÉCHARGER UNE SAUVEGARDE
// ======================================

app.get(
    "/api/sauvegardes/:id/download",
    verifierConnexion,
    async (req, res) => {
        try {
            const sauvegardeId = Number(req.params.id);

            if (!Number.isInteger(sauvegardeId) || sauvegardeId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant invalide."
                });
            }

            const [rows] = await db.execute(
                `SELECT nom_sauvegarde
                 FROM sauvegardes
                 WHERE id = ? AND utilisateur_id = ?`,
                [sauvegardeId, req.session.user.id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Sauvegarde introuvable."
                });
            }

            const nom = path.basename(rows[0].nom_sauvegarde);
            const dossier = path.join(backupDir, nom);
            const chemin = path.join(dossier, "manifest.json");

            if (!fs.existsSync(chemin)) {
                return res.status(404).json({
                    success: false,
                    message: "Manifeste de sauvegarde introuvable."
                });
            }

            res.download(chemin, nom + ".json");

        } catch (error) {
            console.error("ERREUR TÉLÉCHARGEMENT SAUVEGARDE :", error);

            if (!res.headersSent) {
                res.status(500).json({
                    success: false,
                    message: "Erreur lors du téléchargement."
                });
            }
        }
    }
);


// ======================================
// 24. SUPPRIMER UNE SAUVEGARDE
// ======================================

app.delete(
    "/api/sauvegardes/:id",
    verifierConnexion,
    async (req, res) => {
        try {
            const sauvegardeId = Number(req.params.id);

            if (!Number.isInteger(sauvegardeId) || sauvegardeId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant invalide."
                });
            }

            const [rows] = await db.execute(
                `SELECT nom_sauvegarde
                 FROM sauvegardes
                 WHERE id = ? AND utilisateur_id = ?`,
                [sauvegardeId, req.session.user.id]
            );

            if (rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Sauvegarde introuvable."
                });
            }

            const nom = path.basename(rows[0].nom_sauvegarde);
            const chemin = path.join(backupDir, nom);

            if (fs.existsSync(chemin)) {
                await fs.promises.rm(chemin, { recursive: true, force: true });
            }

            await db.execute(
                `DELETE FROM sauvegardes
                 WHERE id = ? AND utilisateur_id = ?`,
                [sauvegardeId, req.session.user.id]
            );

            res.json({
                success: true,
                message: "Sauvegarde supprimée avec succès."
            });

        } catch (error) {
            console.error("ERREUR SUPPRESSION SAUVEGARDE :", error);

            res.status(500).json({
                success: false,
                message: "Erreur lors de la suppression."
            });
        }
    }
);
// ======================================
// 25. JOURNAL DES ACTIVITÉS
// ======================================

app.get(
    "/api/activites",
    verifierConnexion,
    async (req, res) => {
        try {
            const [activites] = await db.execute(
                `SELECT id, action, description, date_activite
                 FROM journal_activites
                 WHERE utilisateur_id = ?
                 ORDER BY date_activite DESC
                 LIMIT 50`,
                [req.session.user.id]
            );

            res.json({
                success: true,
                activites
            });

        } catch (error) {
            console.error("ERREUR JOURNAL :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de récupérer le journal."
            });
        }
    }
);


// ======================================
// 26. STATISTIQUES DU TABLEAU DE BORD
// ======================================

app.get(
    "/api/statistiques",
    verifierConnexion,
    async (req, res) => {
        try {
            const utilisateurId = req.session.user.id;

            // Nombre total de fichiers
            const [fichiers] = await db.execute(
                `SELECT COUNT(*) AS total,
                 COALESCE(SUM(taille), 0) AS stockage
                 FROM fichiers
                 WHERE utilisateur_id = ?`,
                [utilisateurId]
            );

            // Nombre de services actifs
            const [services] = await db.execute(
                `SELECT COUNT(*) AS total
                 FROM abonnements_services
                 WHERE utilisateur_id = ?
                 AND statut = 'actif'`,
                [utilisateurId]
            );

            // Nombre de sauvegardes
            const [sauvegardes] = await db.execute(
                `SELECT COUNT(*) AS total
                 FROM sauvegardes
                 WHERE utilisateur_id = ?`,
                [utilisateurId]
            );

            // Nombre d'activités
            const [activites] = await db.execute(
                `SELECT COUNT(*) AS total
                 FROM journal_activites
                 WHERE utilisateur_id = ?`,
                [utilisateurId]
            );

            const stockageUtilise = Number(fichiers[0].stockage);

            res.json({
                success: true,
                statistiques: {
                    totalFichiers: Number(fichiers[0].total),
                    stockageUtilise,
                    stockageLimite: QUOTA_STOCKAGE,
                    stockageLimiteTo: 1,
                    servicesActifs: Number(services[0].total),
                    totalSauvegardes: Number(sauvegardes[0].total),
                    totalActivites: Number(activites[0].total)
                }
            });

        } catch (error) {
            console.error("ERREUR STATISTIQUES :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de charger les statistiques."
            });
        }
    }
);


// ======================================
// 27. DONNÉES GRAPHIQUE STOCKAGE
// ======================================

app.get(
    "/api/statistiques/stockage",
    verifierConnexion,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT
                    DATE_FORMAT(date_envoi, '%Y-%m') AS mois,
                    COALESCE(SUM(taille), 0) AS total
                 FROM fichiers
                 WHERE utilisateur_id = ?
                 GROUP BY DATE_FORMAT(date_envoi, '%Y-%m')
                 ORDER BY mois ASC
                 LIMIT 12`,
                [req.session.user.id]
            );

            res.json({
                success: true,
                labels: resultat.map(item => item.mois),
                donnees: resultat.map(item => Number(item.total))
            });

        } catch (error) {
            console.error("ERREUR GRAPHIQUE STOCKAGE :", error);

            res.status(500).json({
                success: false,
                message: "Erreur graphique stockage."
            });
        }
    }
);


// ======================================
// 28. DONNÉES GRAPHIQUE SERVICES
// ======================================

app.get(
    "/api/statistiques/services",
    verifierConnexion,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT s.nom, COUNT(a.id) AS total
                 FROM services_cloud s
                 LEFT JOIN abonnements_services a
                 ON a.service_id = s.id
                 AND a.utilisateur_id = ?
                 AND a.statut = 'actif'
                 WHERE s.actif = 1
                 GROUP BY s.id, s.nom
                 ORDER BY s.id ASC`,
                [req.session.user.id]
            );

            res.json({
                success: true,
                labels: resultat.map(item => item.nom),
                donnees: resultat.map(item => Number(item.total))
            });

        } catch (error) {
            console.error("ERREUR GRAPHIQUE SERVICES :", error);

            res.status(500).json({
                success: false,
                message: "Erreur graphique services."
            });
        }
    }
);


// ======================================
// 29. DONNÉES GRAPHIQUE FICHIERS
// ======================================

app.get(
    "/api/statistiques/fichiers",
    verifierConnexion,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT
                    LOWER(SUBSTRING_INDEX(nom_fichier, '.', -1)) AS extension,
                    COUNT(*) AS total
                 FROM fichiers
                 WHERE utilisateur_id = ?
                 GROUP BY extension
                 ORDER BY total DESC`,
                [req.session.user.id]
            );

            res.json({
                success: true,
                labels: resultat.map(item => item.extension),
                donnees: resultat.map(item => Number(item.total))
            });

        } catch (error) {
            console.error("ERREUR GRAPHIQUE FICHIERS :", error);

            res.status(500).json({
                success: false,
                message: "Erreur graphique fichiers."
            });
        }
    }
);


// ======================================
// 30. DONNÉES GRAPHIQUE ACTIVITÉS
// ======================================

app.get(
    "/api/statistiques/activites",
    verifierConnexion,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT action, COUNT(*) AS total
                 FROM journal_activites
                 WHERE utilisateur_id = ?
                 GROUP BY action
                 ORDER BY total DESC`,
                [req.session.user.id]
            );

            res.json({
                success: true,
                labels: resultat.map(item => item.action),
                donnees: resultat.map(item => Number(item.total))
            });

        } catch (error) {
            console.error("ERREUR GRAPHIQUE ACTIVITÉS :", error);

            res.status(500).json({
                success: false,
                message: "Erreur graphique activités."
            });
        }
    }
);
// ======================================
// 31. STATISTIQUES ADMINISTRATEUR
// ======================================

app.get(
    "/api/admin/statistiques",
    verifierAdministrateur,
    async (req, res) => {
        try {
            const [entreprises] = await db.execute(
                "SELECT COUNT(*) AS total FROM entreprises"
            );

            const [utilisateurs] = await db.execute(
                "SELECT COUNT(*) AS total FROM utilisateurs"
            );

            const [services] = await db.execute(
                `SELECT COUNT(*) AS total
                 FROM abonnements_services
                 WHERE statut = 'actif'`
            );

            const [stockage] = await db.execute(
                `SELECT COALESCE(SUM(taille), 0) AS total
                 FROM fichiers`
            );

            res.json({
                success: true,
                statistiques: {
                    entreprises: Number(entreprises[0].total),
                    utilisateurs: Number(utilisateurs[0].total),
                    servicesActifs: Number(services[0].total),
                    stockageUtilise: Number(stockage[0].total),
                    stockageLimiteTo: 1,
                    stockageLimiteOctets: QUOTA_STOCKAGE
                }
            });

        } catch (error) {
            console.error("ERREUR ADMIN STATISTIQUES :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de charger les statistiques administrateur."
            });
        }
    }
);


// ======================================
// 32. LISTE DES ENTREPRISES
// ======================================

app.get(
    "/api/admin/entreprises",
    verifierAdministrateur,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT
                    e.id,
                    e.nom,
                    e.date_creation,
                    u.responsable,
                    u.email
                 FROM entreprises e
                 LEFT JOIN utilisateurs u
                 ON e.responsable_id = u.id
                 ORDER BY e.id DESC`
            );

            res.json({
                success: true,
                admin: { email: req.session.user.email },
                entreprises: resultat
            });

        } catch (error) {
            console.error("ERREUR LISTE ENTREPRISES :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de récupérer les entreprises."
            });
        }
    }
);


// ======================================
// 33. LISTE DES UTILISATEURS
// ======================================

app.get(
    "/api/admin/utilisateurs",
    verifierAdministrateur,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT
                    id,
                    entreprise,
                    responsable,
                    email,
                    role,
                    entreprise_id,
                    date_creation
                 FROM utilisateurs
                 ORDER BY id DESC`
            );

            res.json({
                success: true,
                utilisateurs: resultat
            });

        } catch (error) {
            console.error("ERREUR LISTE UTILISATEURS :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de récupérer les utilisateurs."
            });
        }
    }
);


// ======================================
// 34. LISTE DES SERVICES
// ======================================

app.get(
    "/api/admin/services",
    verifierAdministrateur,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT
                    s.id,
                    s.nom,
                    s.description,
                    s.icone,
                    s.actif,
                    COUNT(CASE WHEN a.statut = 'actif' THEN a.id END) AS abonnements_actifs
                 FROM services_cloud s
                 LEFT JOIN abonnements_services a
                    ON a.service_id = s.id
                 GROUP BY s.id, s.nom, s.description, s.icone, s.actif
                 ORDER BY s.id ASC`
            );

            res.json({
                success: true,
                services: resultat.map(service => ({
                    ...service,
                    actif: Number(service.actif),
                    abonnements_actifs: Number(service.abonnements_actifs)
                }))
            });

        } catch (error) {
            console.error("ERREUR ADMIN SERVICES :", error);
            res.status(500).json({
                success: false,
                message: "Impossible de récupérer les services."
            });
        }
    }
);


// ======================================
// 35. ACTIVITÉS GLOBALES
// ======================================

app.get(
    "/api/admin/activites",
    verifierAdministrateur,
    async (req, res) => {
        try {
            const [resultat] = await db.execute(
                `SELECT
                    j.id,
                    j.utilisateur_id,
                    j.action,
                    j.description,
                    j.date_activite,
                    u.email,
                    u.entreprise
                 FROM journal_activites j
                 LEFT JOIN utilisateurs u
                 ON j.utilisateur_id = u.id
                 ORDER BY j.date_activite DESC
                 LIMIT 100`
            );

            res.json({
                success: true,
                activites: resultat
            });

        } catch (error) {
            console.error("ERREUR ADMIN ACTIVITÉS :", error);

            res.status(500).json({
                success: false,
                message: "Impossible de récupérer les activités."
            });
        }
    }
);


// ======================================
// SURVEILLANCE DU STOCKAGE ADMINISTRATEUR
// ======================================

app.get(
    "/api/admin/stockage",
    verifierAdministrateur,
    async (req, res) => {
        try {
            const [totaux] = await db.execute(
                `SELECT COUNT(*) AS nombre_fichiers,
                        COALESCE(SUM(taille), 0) AS espace_utilise
                 FROM fichiers`
            );

            const [utilisateurs] = await db.execute(
                `SELECT
                    COALESCE(e.nom, stats.entreprise) AS entreprise,
                    COALESCE(resp.responsable, stats.responsable, 'Non renseigné') AS responsable,
                    stats.nombre_fichiers,
                    stats.espace_utilise,
                    ROUND((stats.espace_utilise / ?) * 100, 2) AS pourcentage
                 FROM (
                    SELECT
                        u.entreprise_id,
                        u.entreprise,
                        MAX(CASE WHEN u.role IN ('responsable', 'pme') THEN u.responsable END) AS responsable,
                        COUNT(f.id) AS nombre_fichiers,
                        COALESCE(SUM(f.taille), 0) AS espace_utilise
                    FROM utilisateurs u
                    LEFT JOIN fichiers f ON f.utilisateur_id = u.id
                    WHERE u.role <> 'admin'
                    GROUP BY u.entreprise_id, u.entreprise
                 ) AS stats
                 LEFT JOIN entreprises e ON e.id = stats.entreprise_id
                 LEFT JOIN utilisateurs resp ON resp.id = e.responsable_id
                 ORDER BY entreprise ASC`,
                [QUOTA_STOCKAGE]
            );

            const nombreFichiers = Number(totaux[0].nombre_fichiers || 0);
            const espaceUtilise = Number(totaux[0].espace_utilise || 0);

            res.json({
                success: true,
                stockage: {
                    nombre_fichiers: nombreFichiers,
                    espace_utilise: espaceUtilise,
                    espace_utilise_go: Number((espaceUtilise / (1024 ** 3)).toFixed(3)),
                    espace_utilise_to: Number((espaceUtilise / QUOTA_STOCKAGE).toFixed(6)),
                    limite_octets: QUOTA_STOCKAGE,
                    limite_to: 1
                },
                utilisateurs: utilisateurs.map(item => ({
                    entreprise: item.entreprise,
                    responsable: item.responsable,
                    nombre_fichiers: Number(item.nombre_fichiers || 0),
                    espace_utilise: Number(item.espace_utilise || 0),
                    pourcentage: Math.min(100, Number(item.pourcentage || 0))
                }))
            });

        } catch (error) {
            console.error("ERREUR STOCKAGE ADMIN :", error);
            res.status(500).json({
                success: false,
                message: "Impossible de récupérer la surveillance du stockage."
            });
        }
    }
);


// ======================================
// 36. SUPPRIMER UN UTILISATEUR
// ======================================

app.delete(
    "/api/admin/utilisateurs/:id",
    verifierAdministrateur,
    async (req, res) => {
        let connection;

        try {
            const utilisateurId = Number(req.params.id);

            if (!Number.isInteger(utilisateurId) || utilisateurId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Identifiant invalide."
                });
            }

            if (utilisateurId === req.session.user.id) {
                return res.status(400).json({
                    success: false,
                    message: "Vous ne pouvez pas supprimer votre propre compte."
                });
            }

            connection = await db.getConnection();
            await connection.beginTransaction();

            const [users] = await connection.execute(
                "SELECT id, role FROM utilisateurs WHERE id = ?",
                [utilisateurId]
            );

            if (users.length === 0) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message: "Utilisateur introuvable."
                });
            }

            if (users[0].role === "admin") {
                await connection.rollback();

                return res.status(403).json({
                    success: false,
                    message: "La suppression d'un administrateur n'est pas autorisée ici."
                });
            }

            await connection.execute(
                "DELETE FROM utilisateurs WHERE id = ?",
                [utilisateurId]
            );

            await connection.commit();

            res.json({
                success: true,
                message: "Utilisateur supprimé avec succès."
            });

        } catch (error) {
            if (connection) {
                await connection.rollback();
            }

            console.error("ERREUR SUPPRESSION UTILISATEUR :", error);

            res.status(500).json({
                success: false,
                message: "Erreur lors de la suppression."
            });

        } finally {
            if (connection) {
                connection.release();
            }
        }
    }
);
// ======================================
// 37. DÉCONNEXION
// ======================================

app.post("/api/auth/logout", (req, res) => {
    if (!req.session) {
        return res.json({
            success: true,
            message: "Vous êtes déconnecté."
        });
    }

    const utilisateurId = req.session.user?.id;

    req.session.destroy(async error => {
        if (error) {
            console.error("ERREUR DÉCONNEXION :", error);

            return res.status(500).json({
                success: false,
                message: "Erreur lors de la déconnexion."
            });
        }

        res.clearCookie("connect.sid");

        if (utilisateurId) {
            await enregistrerActivite(
                utilisateurId,
                "Déconnexion",
                "Déconnexion de la plateforme."
            );
        }

        res.json({
            success: true,
            message: "Déconnexion réussie.",
            redirect: "/connexion.html"
        });
    });
});


// ======================================
// 38. GESTION DES ROUTES INTROUVABLES
// ======================================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route introuvable."
    });
});


// ======================================
// 39. GESTION GLOBALE DES ERREURS
// ======================================

app.use((error, req, res, next) => {
    console.error("ERREUR SERVEUR :", error);

    if (res.headersSent) {
        return next(error);
    }

    res.status(500).json({
        success: false,
        message: "Une erreur interne est survenue."
    });
});


// ======================================
// 40. DÉMARRAGE DU SERVEUR
// ======================================

async function demarrerServeur() {
    try {
        // Vérification de la connexion MySQL
        await db.query("SELECT 1");

        console.log("Connexion MySQL réussie.");

        app.listen(PORT, () => {
            console.log("-----------------------------------");
            console.log(" PlateformeCloud démarré avec succès");
            console.log(" Adresse : http://localhost:" + PORT);
            console.log(" Stockage : 1 To par utilisateur");
            console.log(" Taille maximale par fichier : 10 Mo");
            console.log("-----------------------------------");
        });

    } catch (error) {
        console.error("Impossible de démarrer le serveur.");
        console.error("Erreur MySQL :", error.message);

        process.exit(1);
    }
}

demarrerServeur();
