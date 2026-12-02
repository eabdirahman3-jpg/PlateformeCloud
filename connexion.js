
const loginTab = document.getElementById("loginTab");
const registerTab = document.getElementById("registerTab");

const loginForm = document.getElementById("loginForm");
const registerForm = document.getElementById("registerForm");
const message = document.getElementById("message");

// Afficher un message
function showMessage(text, success = false) {
    message.textContent = text;
    message.className = success
        ? "auth-message success"
        : "auth-message error";
}

// Changer de formulaire
loginTab.addEventListener("click", () => {
    loginForm.hidden = false;
    registerForm.hidden = true;

    loginTab.classList.add("active");
    registerTab.classList.remove("active");

    showMessage("");
});

registerTab.addEventListener("click", () => {
    loginForm.hidden = true;
    registerForm.hidden = false;

    registerTab.classList.add("active");
    loginTab.classList.remove("active");

    showMessage("");
});

// Inscription
registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const entreprise = document.getElementById("entreprise").value;
    const responsable = document.getElementById("responsable").value;
    const email = document.getElementById("registerEmail").value;
    const password = document.getElementById("registerPassword").value;

    try {
        const response = await fetch("/api/auth/register", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                entreprise,
                responsable,
                email,
                password
            })
        });

        const data = await response.json();

        if (!response.ok) {
            showMessage(data.message);
            return;
        }

        showMessage(data.message, true);
        registerForm.reset();

        loginForm.reset();
        loginForm.querySelector("#loginEmail").value = email;

        loginForm.hidden = false;
        registerForm.hidden = true;

        loginTab.classList.add("active");
        registerTab.classList.remove("active");

    } catch (error) {
        showMessage("Impossible de contacter le serveur.");
        console.error(error);
    }
});

// Connexion
loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = document.getElementById("loginEmail").value;
    const password = document.getElementById("loginPassword").value;

    try {
        const response = await fetch("/api/auth/login", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                email,
                password
            })
        });

        const data = await response.json();

        if (!response.ok) {
            showMessage(data.message);
            return;
        }

        showMessage("Connexion réussie ! Bienvenue " + data.user.entreprise, true);

        // Redirection temporaire vers l'accueil
        if (data.redirect){
        setTimeout(() => {
            window.location.href = data.redirect;
        }, 800);
    }else{
        showMessage("Erreur : destination de connexion non définie.");
    }

    } catch (error) {
        showMessage("Impossible de contacter le serveur.");
        console.error(error);
    }
});
