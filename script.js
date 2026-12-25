/* =========================================================
   COMFORTSTUDY - AUTENTICAÇÃO LOCAL
   ========================================================= */
document.addEventListener("DOMContentLoaded", async () => {
    // Aguarda o Firebase restaurar a sessão antes de decidir redirecionar.
    if (!window.comfortFirebaseConfigured || !window.comfortAuth) {
        console.error("ComfortStudy: Firebase Auth não foi inicializado.");
        location.replace("index.html");
        return;
    }

    // Espera a restauração da sessão persistida antes de decidir se deve voltar ao login.
    let user = null;
    try {
        if (typeof window.comfortAuth.authStateReady === "function") {
            await window.comfortAuth.authStateReady();
            user = window.comfortAuth.currentUser;
        } else {
            user = await new Promise((resolve) => {
                let unsubscribe = () => {};
                unsubscribe = window.comfortAuth.onAuthStateChanged((currentUser) => {
                    unsubscribe();
                    resolve(currentUser);
                }, () => resolve(null));
            });
        }
    } catch (error) {
        console.error("ComfortStudy: erro ao restaurar a sessão Firebase.", error);
        user = window.comfortAuth.currentUser || null;
    }

    if (!user) {
        location.replace("index.html");
        return;
    }

    // A sincronização remota não pode bloquear a inicialização de toda a interface.
    // Em conexões lentas ou quando o Firestore demora a responder, tarefas, matérias
    // e perfil ficavam sem eventos porque o restante do script nunca era executado.
    if (window.comfortCloudReady && typeof window.comfortCloudReady.then === "function") {
        let cloudWaitTimedOut = false;
        await Promise.race([
            window.comfortCloudReady.catch(error => {
                console.error("ComfortStudy: sincronização inicial indisponível; usando dados locais.", error);
                return false;
            }),
            new Promise(resolve => setTimeout(() => {
                cloudWaitTimedOut = true;
                resolve(false);
            }, 3000))
        ]);
        if (cloudWaitTimedOut) {
            console.warn("ComfortStudy: a nuvem demorou a responder. A interface será iniciada para permitir salvar dados localmente.");
        }
    }

    const STORAGE = {
        tasks: "comfortTasks",
        exams: "comfortExams",
        notices: "comfortNotices",
        studySeconds: "comfortStudySeconds",
        subjectContents: "comfortSubjectContents",
        subjects: "comfortSubjects",
        profile: "comfortProfile"
    };

    // Avisos internos e histórico curto de desfazer (sem alterar os lembretes do sistema).
    function comfortToast(message, options = {}) {
        let host = document.getElementById("comfortToastRegion");
        if (!host) {
            host = document.createElement("div");
            host.id = "comfortToastRegion";
            host.className = "comfort-toast-region";
            host.setAttribute("aria-live", "polite");
            host.setAttribute("aria-atomic", "false");
            document.body.appendChild(host);
        }
        const toast = document.createElement("div");
        toast.className = "comfort-toast " + (options.type || "success");
        const icon = document.createElement("i");
        icon.className = "ph " + (options.type === "error" ? "ph-warning-circle" : options.type === "info" ? "ph-info" : "ph-check-circle");
        icon.setAttribute("aria-hidden", "true");
        const text = document.createElement("span");
        text.className = "comfort-toast-message";
        text.textContent = message;
        toast.append(icon, text);
        if (options.undo) {
            const button = document.createElement("button"); button.type = "button"; button.className = "comfort-toast-undo"; button.textContent = "Desfazer";
            button.addEventListener("click", () => { options.undo(); toast.remove(); });
            toast.appendChild(button);
        }
        const close = document.createElement("button");
        close.type = "button";
        close.className = "comfort-toast-close";
        close.setAttribute("aria-label", "Fechar notificação");
        close.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
        close.addEventListener("click", () => toast.remove());
        toast.appendChild(close);
        host.appendChild(toast);
        window.setTimeout(() => toast.remove(), options.undo ? 9000 : 3600);
    }
    window.comfortToast = comfortToast;
    function comfortNotify(message, type = "error") {
        if (typeof window.comfortToast === "function") {
            window.comfortToast(String(message || "Não foi possível concluir a ação."), { type });
        }
    }
    window.comfortNotify = comfortNotify;
    const UNDO_KEY = "comfortUndoHistory";
    function pushUndo(label, restore) {
        try {
            const history = JSON.parse(localStorage.getItem(UNDO_KEY) || "[]");
            history.push({ label, at: Date.now(), restore });
            localStorage.setItem(UNDO_KEY, JSON.stringify(history.slice(-20)));
        } catch (_) { /* histórico opcional; nunca bloqueia a ação principal */ }
    }
    function undoLastAction() {
        let history = [];
        try { history = JSON.parse(localStorage.getItem(UNDO_KEY) || "[]"); } catch (_) {}
        const last = history.pop();
        if (!last || !last.restore || Date.now() - Number(last.at) > 24 * 60 * 60 * 1000) {
            comfortToast("Não há uma ação recente para desfazer.", { type: "info" }); return;
        }
        try {
            Object.entries(last.restore).forEach(([key, value]) => localStorage.setItem(key, value));
            localStorage.setItem(UNDO_KEY, JSON.stringify(history));
            window.dispatchEvent(new Event("comfort-data-updated"));
            if (typeof updateEverything === "function") updateEverything();
            if (typeof renderSubjects === "function") renderSubjects();
            comfortToast("Ação desfeita: " + last.label + ".");
        } catch (_) { comfortToast("Não foi possível recuperar essa ação.", { type: "error" }); }
    }
    window.comfortUndoLastAction = undoLastAction;
    document.addEventListener("keydown", event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
            const target = event.target;
            if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
            event.preventDefault(); undoLastAction();
        }
    });
    function comfortHasInappropriateLanguage(value) {
        const normalized = String(value || "").toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const blocked = ["puta", "putaria", "puto", "merda", "bosta", "caralho", "foder", "fodase", "fdp", "filho da puta", " arrombado", "vadia", "viado", "buceta", "piroca", "cuzao"];
        return blocked.some(word => new RegExp("(^|[^a-z0-9])" + word.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)", "i").test(normalized));
    }
    window.comfortHasInappropriateLanguage = comfortHasInappropriateLanguage;

    const FIXED_SUBJECTS = [
        { name: "Matemática", icon: "ph-calculator", className: "math" },
        { name: "Português", icon: "ph-book-open-text", className: "portuguese" },
        { name: "História", icon: "ph-landmark", className: "history" },
        { name: "Geografia", icon: "ph-globe", className: "geography" },
        { name: "Física", icon: "ph-atom", className: "physics" },
        { name: "Química", icon: "ph-flask", className: "chemistry" },
        { name: "Biologia", icon: "ph-dna", className: "biology" },
        { name: "Inglês", icon: "ph-translate", className: "english" }
    ];

    const SUBJECT_ICON_BY_CLASS = {
        math: "ph-calculator",
        portuguese: "ph-book-open-text",
        history: "ph-landmark",
        geography: "ph-globe",
        physics: "ph-atom",
        chemistry: "ph-flask",
        biology: "ph-dna",
        english: "ph-translate"
    };

    const SUBJECT_ICON_BY_TOPIC = [
        [/matem|algebra|calculo/, "ph-calculator"],
        [/portugues|literatura|redacao|gramatica/, "ph-book-open-text"],
        [/historia/, "ph-landmark"],
        [/filosofia/, "ph-brain"],
        [/sociologia/, "ph-users-three"],
        [/geografia|cartografia/, "ph-globe"],
        [/fisica|astronomia/, "ph-atom"],
        [/quimica/, "ph-flask"],
        [/biologia|anatomia|ciencias/, "ph-dna"],
        [/ingles|espanhol|frances|idioma|lingua/, "ph-translate"],
        [/arte|desenho/, "ph-palette"],
        [/programacao|computacao|informatica|tecnologia/, "ph-code"],
        [/musica/, "ph-music-notes"],
        [/educacao fisica|esporte/, "ph-person-simple-run"]
    ];

    function subjectIconMarkup(subject) {
        const name = String(subject && subject.name || "")
            .trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const iconClass = SUBJECT_ICON_BY_CLASS[subject && subject.className]
            || (SUBJECT_ICON_BY_TOPIC.find(([pattern]) => pattern.test(name)) || [null, "ph-notebook"])[1];
        return '<i class="ph ' + iconClass + ' subject-symbol" aria-hidden="true"></i>';
    }

    async function validateAttachmentFiles(files) {
        const allowed = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"]);
        const types = await Promise.all(files.map(file => window.comfortInspectAttachmentType
            ? window.comfortInspectAttachmentType(file)
            : Promise.resolve(file.type)));
        const invalidIndex = types.findIndex(type => !allowed.has(type));
        if (invalidIndex >= 0) {
            const file = files[invalidIndex];
            const isHeic = /\.hei[cf]$/i.test(String(file.name || "")) || /image\/hei[cf]/i.test(String(file.type || ""));
            throw new Error(isHeic ? "Esta foto está em HEIC. Salve ou exporte como JPG para anexá-la." : "Não reconheci um dos arquivos. Use um PDF, PNG, JPG, WEBP ou GIF válido.");
        }
        return types;
    }

    function getCustomSubjects() {
        const items = getStorage(STORAGE.subjects, []);
        return Array.isArray(items) ? items.filter(item => item && item.name) : [];
    }

    function getAllSubjects() {
        const all = [...FIXED_SUBJECTS, ...getCustomSubjects()];
        const seen = new Set();
        return all.filter(item => {
            const key = String(item.name).trim().toLocaleLowerCase('pt-BR');
            if (!key || seen.has(key)) return false;
            seen.add(key); return true;
        });
    }

    function addCustomSubject(name) {
        const clean = String(name || '').trim();
        if (!clean) return false;
        if (comfortHasInappropriateLanguage(clean)) { comfortToast("Esse nome contém palavras inadequadas.", { type: "error" }); return false; }
        if (getAllSubjects().some(s => s.name.toLocaleLowerCase('pt-BR') === clean.toLocaleLowerCase('pt-BR'))) {
            comfortToast('Essa matéria já existe.', { type: 'info' }); return false;
        }
        const items = getCustomSubjects();
        items.push({ name: clean, icon: 'ph-notebook', className: 'custom' });
        setStorage(STORAGE.subjects, items);
        return true;
    }

    const pageNames = {
        dashboard: "Visão Geral",
        materias: "Minhas Matérias",
        calendario: "Meu Calendário",
        tarefas: "Minhas Tarefas",
        provas: "Próximas Provas",
        cronometro: "Cronômetro de Estudos",
        avisos: "Avisos",
        desempenho: "Meu Desempenho",
        premium: "Premium",
        perfil: "Meu Perfil",
        planejamento: "Meu Plano de Estudos",
        suporte: "Central de Suporte",
        sobre: "Sobre o ComfortStudy",
        boletim: "Meu Boletim",
        grupos: "Grupos de Estudo",
        assistente: "Assistente de IA",
        "caderno-avancado": "Caderno Digital",
        institucional: "Área Institucional"
    };


   
    function getStorage(key, fallback = []) {
        try {
            const data = JSON.parse(localStorage.getItem(key));
            return data ?? fallback;
        } catch {
            return fallback;
        }
    }

    function setStorage(key, value) {
        localStorage.setItem(key, JSON.stringify(value));
    }


    function getTasks() {
        const tasks = getStorage(STORAGE.tasks, []);
        return Array.isArray(tasks) ? tasks : [];
    }

    function saveTasks(tasks) {
        try {
            setStorage(STORAGE.tasks, tasks);
        } catch (error) {
            console.error("ComfortStudy: falha ao gravar tarefas no armazenamento local.", error);
            throw new Error("Não foi possível salvar a tarefa porque o armazenamento do navegador está cheio ou indisponível. Nenhum dado foi apagado. Verifique o espaço disponível e tente novamente.");
        }
    }


    function getExams() {
        const exams = getStorage(STORAGE.exams, []);
        return Array.isArray(exams) ? exams : [];
    }

    function saveExams(exams) {
        setStorage(STORAGE.exams, exams);
    }


    function getNotices() {
        const notices = getStorage(STORAGE.notices, []);
        return Array.isArray(notices) ? notices : [];
    }

    function saveNotices(notices) {
        setStorage(STORAGE.notices, notices);
    }


    function getStudySeconds() {
        return Number(localStorage.getItem(STORAGE.studySeconds)) || 0;
    }

    function saveStudySeconds(seconds) {
        localStorage.setItem(
            STORAGE.studySeconds,
            String(Math.max(0, Number(seconds) || 0))
        );
    }


    function getSubjectContents() {
        const contents = getStorage(
            STORAGE.subjectContents,
            {}
        );

        return contents &&
            typeof contents === "object" &&
            !Array.isArray(contents)
            ? contents
            : {};
    }

    function saveSubjectContents(contents) {
        try {
            setStorage(STORAGE.subjectContents, contents);
        } catch (error) {
            console.error("ComfortStudy: falha ao gravar conteúdos das matérias.", error);
            throw new Error("Não foi possível salvar o conteúdo porque o armazenamento do navegador está cheio ou indisponível. Nenhum dado foi apagado. Tente novamente após verificar o espaço disponível.");
        }
    }


    function getContentsForSubject(subjectName) {

        const allContents = getSubjectContents();

        if (!Array.isArray(allContents[subjectName])) {
            return [];
        }

        return allContents[subjectName];
    }


    function addSubjectContent(subjectName, content) {
        const allContents = getSubjectContents();
        if (!Array.isArray(allContents[subjectName])) allContents[subjectName] = [];
        const record = typeof content === 'string'
            ? { id: Date.now(), topic: "", title: content.slice(0, 90), text: content, important: false, favorite: false, files: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
            : { id: Date.now(), topic: String(content.topic || "").trim(), title: String(content.title || 'Anotação').trim(), text: String(content.text || '').trim(), important: Boolean(content.important), favorite: Boolean(content.favorite), files: Array.isArray(content.files) ? content.files : [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        allContents[subjectName].push(record);
        saveSubjectContents(allContents);
    }

    function updateSubjectContent(subjectName, contentId, changes) {
        const allContents = getSubjectContents();
        const list = allContents[subjectName];
        if (!Array.isArray(list)) return;
        const item = list.find(c => Number(c.id) === Number(contentId));
        if (!item) return;
        pushUndo("edição do conteúdo", { [STORAGE.subjectContents]: JSON.stringify(getSubjectContents()) });
        Object.assign(item, changes, { updatedAt: new Date().toISOString() });
        saveSubjectContents(allContents);
        showSubjectModal(subjectName);
    }

    window.updateSubjectContent = updateSubjectContent;
    window.addCustomSubject = addCustomSubject;

    function deleteSubjectContent(subjectName, contentId) {

        const allContents = getSubjectContents();

        if (!Array.isArray(allContents[subjectName])) {
            return;
        }

        const removed = allContents[subjectName].find(content => Number(content.id) === Number(contentId));
        if (!removed) return;
        pushUndo("exclusão do conteúdo", { [STORAGE.subjectContents]: JSON.stringify(getSubjectContents()) });
        allContents[subjectName] =
            allContents[subjectName].filter(
                content =>
                    Number(content.id) !== Number(contentId)
            );

        saveSubjectContents(allContents);

        showSubjectModal(subjectName);
        comfortToast("Conteúdo excluído.", { undo: undoLastAction });
    }


    window.deleteSubjectContent = deleteSubjectContent;

    window.toggleSubjectFavorite = function (subjectName, contentId) {
        const item = getContentsForSubject(subjectName).find(c => Number(c.id) === Number(contentId));
        if (!item) return;
        updateSubjectContent(subjectName, contentId, { favorite: !item.favorite });
    };

    window.duplicateSubjectContent = function (subjectName, contentId) {
        const item = getContentsForSubject(subjectName).find(c => Number(c.id) === Number(contentId));
        if (!item) return;
        const copy = { ...item, id: Date.now() + Math.floor(Math.random() * 1000), title: `${item.title || "Anotação"} (cópia)`, favorite: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), files: Array.isArray(item.files) ? item.files.map(file => ({ ...file })) : [] };
        addSubjectContent(subjectName, copy);
        showSubjectModal(subjectName);
    };


    const DEFAULT_PROFILE = {
        name: "Estudante",
        email: "",
        school: "",
        course: "",
        bio: ""
    };


    function getProfile() {

        const profile =
            getStorage(
                STORAGE.profile,
                DEFAULT_PROFILE
            );

        return {
            ...DEFAULT_PROFILE,
            ...(profile || {})
        };
    }


    function saveProfile(profile) {
        setStorage(STORAGE.profile, profile);
    }

    function renderProfileAvatar(photoData, name) {
        const avatars = document.querySelectorAll(".big-avatar, .sidebar .avatar, .user-profile .avatar");
        if (!avatars.length) return;
        const safeImage = typeof photoData === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(photoData);
        avatars.forEach(avatar => {
            if (safeImage) {
                const image = document.createElement("img");
                image.src = photoData;
                image.alt = "Foto de perfil de " + (name || "estudante");
                avatar.replaceChildren(image);
                avatar.classList.add("profile-photo-avatar");
                avatar.classList.remove("emoji-avatar");
            } else {
                const appearance = getStorage("comfortAppearance", {});
                avatar.textContent = appearance.avatar || "👤";
                avatar.classList.add("emoji-avatar");
                avatar.classList.remove("profile-photo-avatar");
            }
        });
    }


    function renderProfile() {

        const profile = getProfile();

       

        const fields = {
            profileNameDisplay: profile.name,
            profileEmailDisplay: profile.email || "Plano Gratuito",
            userName: profile.name,
            userEmail: profile.email,
        };

        Object.entries(fields).forEach(
            ([id, value]) => {

                const element =
                    document.getElementById(id);

                if (!element) return;

                if (
                    element.tagName === "INPUT" ||
                    element.tagName === "TEXTAREA"
                ) {
                    element.value = value || "";
                } else {
                    element.textContent =
                        value || "Não informado";
                }
            }
        );


        

        const form = document.getElementById("profileSettingsForm");
        if (form) {
            if (form.dataset.dirty !== "true") {
                ["name", "email", "school", "course", "classroom", "bio"].forEach(key => {
                    const field = form.elements.namedItem(key);
                    if (field) field.value = profile[key] || "";
                });
                form.dataset.photoData = profile.photoData || "";
                const photoInput = document.getElementById("profilePhotoFile");
                if (photoInput) photoInput.value = "";
            }
        }
        const draftName = form?.dataset.dirty === "true" ? form.elements.namedItem("name")?.value.trim() : profile.name;
        const draftPhoto = form?.dataset.dirty === "true" ? form.dataset.photoData : profile.photoData;
        renderProfileAvatar(draftPhoto, draftName);
    }

    function initializeProfileSettings() {
        const form = document.getElementById("profileSettingsForm");
        if (!form || form.dataset.ready === "true") return;
        form.dataset.ready = "true";
        const status = document.getElementById("profileSaveStatus");
        form.addEventListener("submit", event => {
            event.preventDefault();
            if (!form.reportValidity()) return;
            const profile = Object.fromEntries(["name", "email", "school", "course", "classroom", "bio"].map(key => [key, form.elements.namedItem(key)?.value.trim() || ""]));
            if (!profile.name) { form.elements.namedItem("name").focus(); return; }
            profile.photoData = form.dataset.photoData || "";
            saveProfile({ ...getProfile(), ...profile });
            form.dataset.dirty = "false";
            renderProfile();
            window.dispatchEvent(new Event("comfort-data-updated"));
            if (status) status.textContent = "Alterações salvas.";
        });
        document.getElementById("cancelProfileChanges")?.addEventListener("click", () => {
            form.dataset.dirty = "false";
            renderProfile();
            if (status) status.textContent = "Alterações descartadas.";
        });
        form.addEventListener("input", () => { form.dataset.dirty = "true"; if (status) status.textContent = ""; });
        form.addEventListener("change", () => { form.dataset.dirty = "true"; if (status) status.textContent = ""; });
        const photoInput = document.getElementById("profilePhotoFile");
        photoInput?.addEventListener("change", async () => {
            const file = photoInput.files && photoInput.files[0];
            if (!file) return;
            let imageType = "";
            try { imageType = window.comfortInspectAttachmentType ? await window.comfortInspectAttachmentType(file) : file.type; }
            catch (_) { imageType = ""; }
            if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(imageType) || file.size > 350 * 1024) {
                photoInput.value = "";
                const isHeic = /\.hei[cf]$/i.test(String(file.name || "")) || /image\/hei[cf]/i.test(String(file.type || ""));
                if (status) status.textContent = isHeic ? "Esta foto está em HEIC. Escolha ou exporte uma versão JPG de até 350 KB." : "Escolha uma imagem JPG, PNG, WEBP ou GIF válida de até 350 KB.";
                return;
            }
            const normalizedFile = file.type === imageType ? file : new File([file], file.name || "foto", { type: imageType });
            const reader = new FileReader();
            reader.onload = () => {
                if (typeof reader.result !== "string" || !/^data:image\/(png|jpeg|webp|gif);base64,/i.test(reader.result)) {
                    if (status) status.textContent = "Formato de imagem não compatível.";
                    return;
                }
                form.dataset.photoData = reader.result;
                form.dataset.dirty = "true";
                renderProfileAvatar(reader.result, form.elements.namedItem("name").value.trim());
                if (status) status.textContent = "Foto selecionada. Salve as alterações para confirmar.";
            };
            reader.onerror = () => { if (status) status.textContent = "Não foi possível abrir essa imagem."; };
            reader.readAsDataURL(normalizedFile);
        });
        document.getElementById("removeProfilePhoto")?.addEventListener("click", () => {
            form.dataset.photoData = "";
            form.dataset.dirty = "true";
            if (photoInput) photoInput.value = "";
            renderProfileAvatar("", form.elements.namedItem("name").value.trim());
            if (status) status.textContent = "A foto será removida ao salvar.";
        });
    }


    
    function escapeHTML(value) {

        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function safeAttachmentDataUrl(value) {
        if (typeof value !== "string") return "";
        if (/^data:(application\/pdf|image\/(png|jpeg|webp|gif));base64,[A-Za-z0-9+/=]+$/i.test(value)) return value;
        try {
            const url = new URL(value);
            const bucket = window.COMFORT_FIREBASE_CONFIG && window.COMFORT_FIREBASE_CONFIG.storageBucket;
            const path = decodeURIComponent(url.pathname);
            const supabaseHost = "qcferdvpdtiernawkojm.supabase.co";
            if (url.protocol === "https:" && url.hostname === supabaseHost && path.startsWith("/storage/v1/object/sign/comfortstudy-attachments/users/")) return url.href;
            if (url.protocol === "https:" && url.hostname === "firebasestorage.googleapis.com" && bucket && path.startsWith("/v0/b/" + bucket + "/o/users/")) return url.href;
        } catch (_) {}
        return "";
    }


    document.addEventListener("click",async event=>{
        const button=event.target.closest("[data-task-attachment],[data-subject-attachment]");
        if(!button)return;
        let file;
        if(button.hasAttribute("data-task-attachment")){
            const task=getTasks().find(t=>String(t.id)===button.dataset.taskAttachment);
            if(task){const files=getStorage("comfortTaskFiles",{});file=(files[String(task.id)]||files[String(task.attachmentSourceId)]||[])[Number(button.dataset.fileIndex)];}
        }else{
            const note=getContentsForSubject(button.dataset.subjectAttachment).find(n=>String(n.id)===button.dataset.contentId);
            file=note?.files?.[Number(button.dataset.fileIndex)];
        }
        if(!file)return;
        const tab=window.open("about:blank","_blank");if(tab)tab.opener=null;
        try{
            let url=file.storagePath||file.path?await window.comfortGetAttachmentUrl(file):safeAttachmentDataUrl(file.dataUrl||file.storageUrl);
            if(!tab||!url||!safeAttachmentDataUrl(url))throw Error("Não foi possível abrir o anexo. Confira a conexão e a permissão de abrir novas abas.");
            if(url.startsWith("data:")){const response=await fetch(url);url=URL.createObjectURL(await response.blob());}
            tab.location.replace(url);
        }catch(error){tab?.close();comfortNotify(error.message||"Anexo indisponível.","error");}
    });

    function formatDate(dateString) {

        if (!dateString) return "";

        const date =
            new Date(
                `${dateString}T00:00:00`
            );

        if (Number.isNaN(date.getTime())) {
            return dateString;
        }

        return date.toLocaleDateString(
            "pt-BR"
        );
    }


    function getTodayString() {

        const today = new Date();

        return `${today.getFullYear()}-${String(
            today.getMonth() + 1
        ).padStart(2, "0")}-${String(
            today.getDate()
        ).padStart(2, "0")}`;
    }


    function getDaysUntil(dateString) {

        if (!dateString) return 0;

        const today =
            new Date(
                `${getTodayString()}T00:00:00`
            );

        const date =
            new Date(
                `${dateString}T00:00:00`
            );

        const difference =
            date.getTime() -
            today.getTime();

        return Math.round(
            difference /
            (1000 * 60 * 60 * 24)
        );
    }


    function getDaysLabel(dateString) {

        const days =
            getDaysUntil(dateString);

        if (days < 0) return "Passada";
        if (days === 0) return "Hoje";
        if (days === 1) return "Amanhã";

        return `Em ${days} dias`;
    }


    function getSubject(subjectName) {

        return getAllSubjects().find(
            subject =>
                subject.name.toLowerCase() ===
                String(subjectName).toLowerCase()
        ) || {
            name: subjectName,
            icon: "ph-notebook",
            className: "custom"
        };
    }


    function emptyMessage(
        icon,
        title,
        text
    ) {

        return `
            <div
                style="
                    padding:24px;
                    text-align:center;
                ">

                <div
                    style="
                        font-size:32px;
                        margin-bottom:8px;
                    ">

                    ${icon}

                </div>

                <h3>
                    ${escapeHTML(title)}
                </h3>

                <p>
                    ${escapeHTML(text)}
                </p>

            </div>
        `;
    }


    function openPage(
        page,
        shouldScroll = true
    ) {

        document
            .querySelectorAll(".page-section")
            .forEach(section => {

                section.classList.remove(
                    "active-page"
                );

                section.style.display = "none";
            });


        const selectedPage =
            document.getElementById(
                `page-${page}`
            );


        if (selectedPage) {
            document.body.dataset.activePage = page;
            selectedPage.classList.add(
                "active-page"
            );

            selectedPage.style.display =
                "block";
        }


        document
            .querySelectorAll("[data-page]")
            .forEach(item => {

                item.classList.remove(
                    "active"
                );
            });


        document
            .querySelectorAll(
                `[data-page="${page}"]`
            )
            .forEach(item => {

                item.classList.add(
                    "active"
                );
            });


        const title =
            document.getElementById(
                "page-title"
            );


        if (title) {

            title.textContent =
                pageNames[page] ||
                "ComfortStudy";
        }


        if (page === "desempenho") {
            updatePerformance();
        }

        if (page === "materias") {
            renderSubjects();
        }

        if (page === "tarefas") {
            renderTasks();
        }

        if (page === "provas") {
            renderExams();
        }

        if (page === "avisos") {
            renderNotices();
        }

        if (page === "calendario") {
            createCalendar();
        }

        if (page === "perfil") {
            renderProfile();
        }


        window.dispatchEvent(new CustomEvent("comfort-page-changed",{detail:{page}}));
        if (shouldScroll) {

            window.scrollTo({
                top: 0,
                behavior: "smooth"
            });
        }
    }


    window.openPage =
        openPage;


    const mobileMoreButton = document.getElementById("mobileMoreButton");
    const mobileMoreMenu = document.getElementById("mobileMoreMenu");
    const mobileMoreBackdrop = document.getElementById("mobileMoreBackdrop");
    const closeMobileMore = document.getElementById("closeMobileMore");

    function setMobileMoreOpen(isOpen) {
        if (!mobileMoreMenu || !mobileMoreBackdrop || !mobileMoreButton) return;
        mobileMoreMenu.hidden = !isOpen;
        mobileMoreBackdrop.hidden = !isOpen;
        mobileMoreButton.setAttribute("aria-expanded", String(isOpen));
        document.body.classList.toggle("mobile-more-open", isOpen);
    }

    if (mobileMoreButton) {
        mobileMoreButton.addEventListener("click", () => {
            setMobileMoreOpen(mobileMoreMenu.hidden);
        });
    }
    if (closeMobileMore) closeMobileMore.addEventListener("click", () => setMobileMoreOpen(false));
    if (mobileMoreBackdrop) mobileMoreBackdrop.addEventListener("click", () => setMobileMoreOpen(false));

    document
        .querySelectorAll("[data-page]")
        .forEach(button => {

            button.addEventListener(
                "click",
                event => {

                    event.preventDefault();

                    const page = button.getAttribute("data-page");
                    if (page) {
                        openPage(page);
                        setMobileMoreOpen(false);
                    }
                }
            );
        });


    
    const modal =
        document.getElementById("modal");

    const modalTitle =
        document.getElementById(
            "modalTitle"
        );

    const modalBody =
        document.getElementById(
            "modalBody"
        );

    const closeModalButton =
        document.getElementById(
            "closeModal"
        );

    let modalPreviousFocus = null;


    function openModal(
        title,
        content
    ) {

        if (!modal) return;

        if (!modal.classList.contains("show")) {
            modalPreviousFocus = document.activeElement;
        }
        modal.querySelector(".modal-content")?.classList.remove("cs-compact-modal");

        if (modalTitle) {
            modalTitle.textContent =
                title;
        }

        if (modalBody) {
            modalBody.innerHTML =
                content;
        }

        modal.classList.add("show");
        modal.style.display =
            "flex";
        modal.setAttribute("aria-hidden", "false");
        document.body.classList.add("modal-open");
        modal.querySelector(".modal-content")?.focus({ preventScroll: true });
    }


    function closeModal() {

        if (!modal) return;

        modal.classList.remove("show");
        modal.style.display =
            "none";
        modal.setAttribute("aria-hidden", "true");
        document.body.classList.remove("modal-open");
        if (modalPreviousFocus?.isConnected) modalPreviousFocus.focus({ preventScroll: true });
        modalPreviousFocus = null;
    }


    window.openModal =
        openModal;

    window.closeModal =
        closeModal;


    if (closeModalButton) {

        closeModalButton.addEventListener(
            "click",
            closeModal
        );
    }


    if (modal) {

        modal.addEventListener(
            "click",
            event => {

                if (
                    event.target === modal
                ) {
                    closeModal();
                }
            }
        );
    }


    document.addEventListener(
        "keydown",
        event => {

            if (
                event.key === "Escape"
            ) {
                closeModal();
            }
        }
    );


    
    function taskForm() {
        const options = getAllSubjects().map(subject =>
            '<option value="' + escapeHTML(subject.name) + '">' + escapeHTML(subject.name) + '</option>'
        ).join("");
        return '<form id="taskForm" class="modal-form">' +
            '<label for="taskName">Nome da tarefa</label>' +
            '<input type="text" id="taskName" placeholder="Ex: Fazer exercícios de matemática" required>' +
            '<label for="taskSubject">Matéria</label>' +
            '<select id="taskSubject" required><option value="">Selecione a matéria</option>' + options + '</select>' +
            '<label for="taskDate">Data de entrega</label>' +
            '<input type="date" id="taskDate" min="' + getTodayString() + '" required>' +
            '<label for="taskDescription">Instruções (opcional)</label>' +
            '<textarea id="taskDescription" rows="3" maxlength="1200" placeholder="Anote o que precisa fazer"></textarea>' +
            '<label for="taskSteps">Checklist (uma etapa por linha)</label>' +
            '<textarea id="taskSteps" rows="3" maxlength="1000" placeholder="Ler o capítulo&#10;Resolver os exercícios"></textarea>' +
            '<label for="taskRecurrence">Repetição</label>' +
            '<select id="taskRecurrence"><option value="">Não repetir</option><option value="daily">Todos os dias</option><option value="weekly">Toda semana</option></select>' +
            '<label for="taskFiles">Anexar PDF ou imagem (JPG, PNG, WEBP ou GIF)</label>' +
            '<input type="file" id="taskFiles" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,application/pdf,image/png,image/jpeg,image/webp,image/gif" multiple>' +
            '<small>Com armazenamento seguro configurado, os anexos ficam disponíveis nos seus outros aparelhos. Sem ele, o modo local aceita até 700 KB no total.</small>' +
            '<button type="submit" class="btn-primary">Adicionar tarefa</button></form>';
    }

    function showTaskModal() {

        openModal(
            "Nova Tarefa",
            taskForm()
        );

        const form =
            document.getElementById(
                "taskForm"
            );


        if (form) {

        form.addEventListener(
                "submit",
                event => {

                    event.preventDefault();

                    addTask();
                }
            );
        }
    }


    async function addTask() {
        const nameInput = document.getElementById("taskName");
        const subjectInput = document.getElementById("taskSubject");
        const dateInput = document.getElementById("taskDate");
        if (!nameInput || !subjectInput || !dateInput) return;

        const submitButton = document.querySelector("#taskForm [type='submit']");
        if (submitButton?.disabled) return;
        if (submitButton) { submitButton.disabled = true; submitButton.dataset.originalText = submitButton.textContent; submitButton.textContent = "Salvando..."; }
        const name = nameInput.value.trim();
        const subject = subjectInput.value;
        const date = dateInput.value;
        const description = (document.getElementById("taskDescription") || {}).value || "";
        const recurrence = (document.getElementById("taskRecurrence") || {}).value || "";
        const stepsText = (document.getElementById("taskSteps") || {}).value || "";
        const fileInput = document.getElementById("taskFiles");
        const files = Array.from(fileInput && fileInput.files || []);

        if (!name || !subject || !date) {
            if (submitButton) { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Adicionar tarefa"; }
            comfortToast("Preencha o nome, a matéria e a data.", { type: "info" }); return;
        }
        if (comfortHasInappropriateLanguage([name, description, stepsText].join(" "))) {
            if (submitButton) { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Adicionar tarefa"; }
            comfortToast("Revise o texto: encontramos palavras inadequadas.", { type: "error" }); return;
        }
        try { await validateAttachmentFiles(files); }
        catch (error) { if (submitButton) { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Adicionar tarefa"; } comfortToast(error.message || "Não foi possível reconhecer um dos arquivos.", { type: "error" }); return; }
        const totalFileBytes = files.reduce((sum, file) => sum + file.size, 0);
        const cloudStorageAvailable = Boolean(window.comfortAttachmentStorageReady && window.comfortAttachmentStorageReady());
        if (files.some(file => file.size > 10 * 1024 * 1024) || totalFileBytes > 20 * 1024 * 1024) {
            if (submitButton) { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Adicionar tarefa"; }
            comfortToast("Cada arquivo pode ter até 10 MB e os anexos podem somar até 20 MB.", { type: "info" }); return;
        }
        if (!cloudStorageAvailable && totalFileBytes > 700 * 1024) {
            if (submitButton) { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Adicionar tarefa"; }
            comfortToast("Para anexos acima de 700 KB, configure o armazenamento de anexos.", { type: "info" }); return;
        }

        try {
            const taskId = Date.now();
            const fileData = await Promise.all(files.map(file => window.comfortPrepareAttachmentFile
                ? window.comfortPrepareAttachmentFile(file, "tarefas-" + taskId)
                : new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: reader.result }); reader.onerror = reject; reader.readAsDataURL(file); })));
            const fallbackBytes = fileData.filter(file => file.dataUrl).reduce((sum, file) => sum + (Number(file.size) || 0), 0);
            if (fallbackBytes > 700 * 1024) throw new Error("Sem o Storage, os anexos locais podem somar até 700 KB.");
            const task = {
                id: taskId,
                name: name,
                subject: subject,
                date: date,
                description: description.trim(),
                steps: stepsText.split(/\r?\n/).map(step => step.trim()).filter(Boolean).slice(0, 10).map(text => ({ text: text, done: false })),
                recurrence: recurrence,
                completed: false,
                createdAt: new Date().toISOString()
            };
            // Salva a tarefa primeiro: falha no armazenamento de anexos nunca deve
            // impedir que o aluno consiga cadastrar a tarefa.
            const tasks = getTasks();
            tasks.push(task);
            saveTasks(tasks);

            let attachmentsSaved = true;
            if (fileData.length) {
                try {
                    const taskFiles = JSON.parse(localStorage.getItem("comfortTaskFiles") || "{}");
                    taskFiles[String(task.id)] = fileData;
                    localStorage.setItem("comfortTaskFiles", JSON.stringify(taskFiles));
                } catch (attachmentError) {
                    attachmentsSaved = false;
                    console.error("ComfortStudy: tarefa salva, mas não foi possível guardar os anexos neste aparelho.", attachmentError);
                }
            }

            closeModal();
            updateEverything();
            checkDueDateNotifications();
            if (!attachmentsSaved) {
                comfortToast("Tarefa salva, mas os anexos não couberam neste aparelho.", { type: "info" });
            } else if (fileData.some(file => file.storagePending)) {
                comfortToast("Tarefa salva neste aparelho; um anexo não foi sincronizado.", { type: "info" });
            } else {
                comfortToast("Tarefa adicionada com sucesso!");
            }
        } catch (error) {
            console.error("ComfortStudy: não foi possível salvar a tarefa", error);
            comfortToast(error && error.message ? error.message : "Não foi possível salvar a tarefa ou os anexos.", { type: "error" });
        } finally { if (submitButton) { submitButton.disabled = false; submitButton.textContent = submitButton.dataset.originalText || "Adicionar tarefa"; } }
    }

    window.addTask = addTask;

    ["newTaskButton", "dashboardAddTask", "newTaskPageButton"].forEach(id => {
        const button = document.getElementById(id);
        if (button) button.addEventListener("click", showTaskModal);
    });

    let currentTaskFilter =
        "all";


    function renderTaskItem(task, showDelete = true) {
        const subject = getSubject(task.subject);
        let taskFiles = [];
        try {
            const allFiles = JSON.parse(localStorage.getItem("comfortTaskFiles") || "{}");
            const fileKey = task.attachmentSourceId || task.id;
            taskFiles = Array.isArray(allFiles[String(task.id)]) ? allFiles[String(task.id)] : (Array.isArray(allFiles[String(fileKey)]) ? allFiles[String(fileKey)] : []);
        } catch (_) {}
        const steps = Array.isArray(task.steps) ? task.steps : [];
        const hasDetails = task.description || steps.length || taskFiles.length || task.recurrence;
        let html = '<div class="task-item ' + (task.completed ? "completed" : "") + '" data-task-id="' + Number(task.id) + '">' +
            '<div class="task-check"><button type="button" class="small-button" onclick="toggleTask(' + Number(task.id) + ')" title="' + (task.completed ? "Desmarcar tarefa" : "Marcar como concluída") + '">' + (task.completed ? "✓" : "○") + '</button></div>' +
            '<span class="task-subject ' + subject.className + '">' + subjectIconMarkup(subject) + escapeHTML(subject.name) + '</span>' +
            '<span class="task-title">' + escapeHTML(task.name) + '</span>' +
            '<span class="task-date">' + formatDate(task.date) + '</span>';
        if (task.recurrence) html += '<span class="task-recurrence">' + (task.recurrence === "daily" ? "Diária" : "Semanal") + '</span>';
        if (showDelete) html += '<button type="button" class="small-button" onclick="deleteTask(' + Number(task.id) + ')" title="Excluir tarefa"><i class="ph-duotone ph-trash" aria-hidden="true"></i></button>';
        if (hasDetails) {
            html += '<div class="task-extra"><details data-task-id="' + Number(task.id) + '"><summary>Instruções, checklist e anexos</summary>' +
                (task.description ? '<p>' + escapeHTML(task.description) + '</p>' : "");
            if (steps.length) {
                html += '<div class="task-checklist">' + steps.map((step, index) =>
                    '<label class="' + (step.done ? "task-step-done" : "") + '"><input type="checkbox" ' + (step.done ? "checked" : "") + ' onchange="toggleTaskStep(' + Number(task.id) + ',' + index + ',this.checked)"><span>' + escapeHTML(step.text) + '</span></label>'
                ).join("") + '</div>';
            }
            if (taskFiles.length) {
                html += '<div class="task-files">' + taskFiles.map((file,index) =>
                    '<button type="button" class="small-button" data-task-attachment="'+Number(task.id)+'" data-file-index="'+index+'"><i class="ph-duotone ph-paperclip" aria-hidden="true"></i> '+escapeHTML(file.name||"Anexo")+'</button>'
                ).join("") + '</div>';
            }
            if (task.recurrence) html += '<p>Esta tarefa se repete ' + (task.recurrence === "daily" ? "diariamente" : "semanalmente") + ' quando for concluída.</p>';
            html += '</details></div>';
        }
        html += '</div>';
        return html;
    }

    window.toggleTaskStep = function (taskId, stepIndex, checked) {
        const tasks = getTasks();
        const task = tasks.find(item => Number(item.id) === Number(taskId));
        if (!task || !Array.isArray(task.steps) || !task.steps[stepIndex]) return;
        task.steps[stepIndex].done = Boolean(checked);
        const openedIds = new Set(Array.from(document.querySelectorAll("details[data-task-id][open]")).map(details => details.dataset.taskId));
        saveTasks(tasks);
        renderTasks();
        updateDashboard();
        document.querySelectorAll("details[data-task-id]").forEach(details => {
            if (openedIds.has(details.dataset.taskId)) details.open = true;
        });
    };

    function renderTasks() {

        const list =
            document.getElementById(
                "fullTaskList"
            );


        if (!list) return;


        const searchInput =
            document.getElementById(
                "taskSearch"
            );


        const search =
            searchInput
                ? searchInput.value.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
                : "";


        let tasks =
            getTasks();


        if (search) {

            tasks =
                tasks.filter(task =>

                    String(task.name)
                        .toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
                        .includes(search)

                    ||

                    String(task.subject)
                        .toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
                        .includes(search)

                );
        }


        if (
            currentTaskFilter ===
            "pending"
        ) {

            tasks =
                tasks.filter(
                    task =>
                        !task.completed
                );
        }


        if (
            currentTaskFilter ===
            "completed"
        ) {

            tasks =
                tasks.filter(
                    task =>
                        task.completed
                );
        }


        tasks.sort((a, b) => {

            if (
                a.completed !==
                b.completed
            ) {

                return a.completed
                    ? 1
                    : -1;
            }


            return String(a.date)
                .localeCompare(
                    String(b.date)
                );
        });


        if (tasks.length === 0) {

            list.innerHTML =
                emptyMessage(
                    '<i class="ph-duotone ph-check-square" aria-hidden="true"></i>',
                    "Nenhuma tarefa encontrada",
                    search
                        ? "Tente pesquisar outro termo."
                        : "Adicione uma nova tarefa para começar."
                );

            return;
        }


        list.innerHTML =
            tasks
                .map(task =>
                    renderTaskItem(task)
                )
                .join("");
    }


    function toggleTask(id) {

        const tasks =
            getTasks();


        const task =
            tasks.find(
                item =>
                    Number(item.id) ===
                    Number(id)
            );


        if (!task) return;


        task.completed =
            !task.completed;


        if (task.completed) {

            task.completedAt =
                new Date().toISOString();

        } else {

            delete task.completedAt;
        }


        if (task.completed && (task.recurrence === "daily" || task.recurrence === "weekly")) {
            const parts = String(task.date).split("-").map(Number);
            const nextDate = new Date(parts[0], parts[1] - 1, parts[2], 12);
            nextDate.setDate(nextDate.getDate() + (task.recurrence === "daily" ? 1 : 7));
            const nextDateText = nextDate.getFullYear() + "-" + String(nextDate.getMonth() + 1).padStart(2, "0") + "-" + String(nextDate.getDate()).padStart(2, "0");
            const alreadyGenerated = tasks.some(item => Number(item.recursFrom) === Number(task.id));
            if (!alreadyGenerated) {
                const nextId = Date.now() + Math.floor(Math.random() * 1000);
                tasks.push({
                    id: nextId,
                    name: task.name,
                    subject: task.subject,
                    date: nextDateText,
                    description: task.description || "",
                    steps: (Array.isArray(task.steps) ? task.steps : []).map(step => ({ text: step.text, done: false })),
                    recurrence: task.recurrence,
                    recursFrom: task.id,
                    attachmentSourceId: task.attachmentSourceId || task.id,
                    completed: false,
                    createdAt: new Date().toISOString()
                });
            }
        }

        saveTasks(tasks);

        updateEverything();
    }


    window.toggleTask =
        toggleTask;


    function deleteTask(id) {
        const allTasks = getTasks();
        const removed = allTasks.find(task => Number(task.id) === Number(id));
        if (!removed) return;
        pushUndo("exclusão da tarefa", { [STORAGE.tasks]: JSON.stringify(allTasks) });
        const tasks = allTasks.filter(task => Number(task.id) !== Number(id));
        saveTasks(tasks);

        if (removed) {
            try {
                const files = JSON.parse(localStorage.getItem("comfortTaskFiles") || "{}");
                const fileKey = String(removed.attachmentSourceId || removed.id);
                const stillReferenced = tasks.some(task => String(task.attachmentSourceId || task.id) === fileKey);
                // Mantém os anexos durante a janela de desfazer; a tarefa restaurada continua íntegra.
                localStorage.setItem("comfortTaskFiles", JSON.stringify(files));
            } catch (_) {}
        }
        updateEverything();
        comfortToast("Tarefa excluída.", { undo: undoLastAction });
    }

    window.deleteTask =
        deleteTask;


    const taskSearch =
        document.getElementById(
            "taskSearch"
        );


    if (taskSearch) {

        taskSearch.addEventListener(
            "input",
            renderTasks
        );
    }


    document
        .querySelectorAll(".filter")
        .forEach(button => {

            button.addEventListener(
                "click",
                () => {

                    document
                        .querySelectorAll(
                            ".filter"
                        )
                        .forEach(item =>
                            item.classList.remove(
                                "active"
                            )
                        );


                    button.classList.add(
                        "active"
                    );


                    currentTaskFilter =
                        button.dataset.filter ||
                        "all";


                    renderTasks();
                }
            );
        });


    
    function updateDashboard() {

        const tasks =
            getTasks();

        const exams =
            getExams();


        const pending =
            tasks.filter(
                task =>
                    !task.completed
            ).length;


        const completed =
            tasks.filter(
                task =>
                    task.completed
            ).length;


        const completedExams =
            exams.filter(
                exam =>
                    exam.completed
            ).length;


        const prazo =
            document.getElementById(
                "dashboard-prazos"
            );


        if (prazo) {

            prazo.textContent =
                `${pending} ${
                    pending === 1
                        ? "Atividade"
                        : "Atividades"
                }`;
        }


        const concluidas =
            document.getElementById(
                "dashboard-concluidas"
            );


        if (concluidas) {

            concluidas.textContent =
                `${completed} ${
                    completed === 1
                        ? "Tarefa"
                        : "Tarefas"
                }`;
        }


        const materias =
            document.getElementById(
                "dashboard-materias"
            );


        if (materias) {

            materias.textContent =
                `${FIXED_SUBJECTS.length} Disciplinas`;
        }


       

        const dashboardTaskList =
            document.getElementById(
                "dashboardTaskList"
            );


        if (dashboardTaskList) {

            const pendingTasks =
                tasks
                    .filter(
                        task =>
                            !task.completed
                    )
                    .sort(
                        (a, b) =>
                            String(a.date)
                                .localeCompare(
                                    String(b.date)
                                )
                    )
                    .slice(0, 5);


            if (
                pendingTasks.length ===
                0
            ) {

                dashboardTaskList.innerHTML =
                    emptyMessage(
                        "✓",
                        "Nenhuma tarefa pendente",
                        "Você está em dia!"
                    );

            } else {

                dashboardTaskList.innerHTML =
                    pendingTasks
                        .map(task =>
                            renderTaskItem(
                                task,
                                false
                            )
                        )
                        .join("");
            }
        }


       

        const dashboardExamList =
            document.getElementById(
                "dashboardExamList"
            );


        if (dashboardExamList) {

            const today =
                getTodayString();


            const upcomingExams =
                exams
                    .filter(
                        exam =>
                            exam.date &&
                            exam.date >= today &&
                            !exam.completed
                    )
                    .sort(
                        (a, b) =>
                            String(a.date)
                                .localeCompare(
                                    String(b.date)
                                )
                    )
                    .slice(0, 5);


            if (
                upcomingExams.length ===
                0
            ) {

                dashboardExamList.innerHTML =
                    emptyMessage(
                        "📅",
                        "Nenhuma prova pendente",
                        completedExams > 0
                            ? `${completedExams} prova(s) concluída(s).`
                            : "Cadastre uma prova para acompanhar."
                    );

            } else {

                dashboardExamList.innerHTML =
                    upcomingExams
                        .map(
                            exam =>
                                renderExamPreview(
                                    exam,
                                    false
                                )
                        )
                        .join("");
            }
        }


        updateNotificationCount();
    }


   
    function examForm() {

        return `
            <form
                id="examForm"
                class="modal-form">

                <label for="examName">
                    Nome da prova
                </label>

                <input
                    type="text"
                    id="examName"
                    placeholder="Ex: Prova de Matemática"
                    required
                >

                <label for="examSubject">
                    Matéria
                </label>

                <select
                    id="examSubject"
                    required>

                    <option value="">
                        Selecione a matéria
                    </option>

                    ${getAllSubjects().map(
                        subject => `
                            <option
                                value="${escapeHTML(subject.name)}">

                                ${escapeHTML(
                                    subject.name
                                )}

                            </option>
                        `
                    ).join("")}

                </select>

                <label for="examDate">
                    Data da prova
                </label>

                <input
                    type="date"
                    id="examDate"
                    min="${getTodayString()}"
                    required
                >

                <button
                    type="submit"
                    class="btn-primary">

                    Adicionar prova

                </button>

            </form>
        `;
    }


    function showExamModal() {

        openModal(
            "Nova Prova",
            examForm()
        );


        const form =
            document.getElementById(
                "examForm"
            );


        if (form) {

            form.addEventListener(
                "submit",
                event => {

                    event.preventDefault();

                    addExam();
                }
            );
        }
    }


    function addExam() {

        const nameInput =
            document.getElementById(
                "examName"
            );

        const subjectInput =
            document.getElementById(
                "examSubject"
            );

        const dateInput =
            document.getElementById(
                "examDate"
            );


        if (
            !nameInput ||
            !subjectInput ||
            !dateInput
        ) {
            return;
        }


        const name =
            nameInput.value.trim();

        const subject =
            subjectInput.value;

        const date =
            dateInput.value;


        if (
            !name ||
            !subject ||
            !date
        ) {

            comfortNotify(
                "Preencha todos os campos."
            );

            return;
        }


        const exams =
            getExams();


        exams.push({

            id: Date.now(),

            name,

            subject,

            date,

            completed: false,

            createdAt:
                new Date().toISOString()

        });


        saveExams(exams);

        closeModal();

        updateEverything();

        /*
         * Se a permissão já estiver ativa, a nova prova
         * passa a participar imediatamente das verificações.
         */
        checkDueDateNotifications();


        comfortNotify(
            "Prova adicionada com sucesso! "
        );
    }


    window.addExam =
        addExam;


    const newExamButton =
        document.getElementById(
            "newExamButton"
        );


    if (newExamButton) {

        newExamButton.addEventListener(
            "click",
            showExamModal
        );
    }


    function renderExamPreview(
        exam,
        showDelete = true
    ) {

        const days =
            getDaysUntil(exam.date);


        return `
            <div
                class="exam-preview
                ${exam.completed ? "completed" : ""}"
                data-exam-id="${Number(exam.id)}">

                <div class="exam-icon">
                    <i class="ph ${exam.completed ? "ph-check-circle" : "ph-exam"}" aria-hidden="true"></i>
                </div>


                <div>

                    <strong>
                        ${escapeHTML(exam.name)}
                    </strong>

                    <p>
                        ${escapeHTML(exam.subject)}
                        •
                        ${formatDate(exam.date)}
                    </p>

                    <small>
                        ${
                            exam.completed
                                ? "✓ Prova concluída"
                                : getDaysLabel(exam.date)
                        }
                    </small>

                </div>


                <div class="days-left">

                    <strong>
                        ${
                            exam.completed
                                ? "✓"
                                : days < 0
                                    ? "-"
                                    : days
                        }
                    </strong>

                    <span>
                        ${
                            exam.completed
                                ? "feita"
                                : days === 0
                                    ? "hoje"
                                    : "dias"
                        }
                    </span>

                </div>


                <button
                    type="button"
                    class="small-button"
                    onclick="toggleExam(${Number(exam.id)})"
                    title="${
                        exam.completed
                            ? "Desmarcar prova"
                            : "Marcar prova como concluída"
                    }">

                    ${
                        exam.completed
                            ? '<i class="ph-duotone ph-arrow-counter-clockwise" aria-hidden="true"></i>'
                            : '<i class="ph-duotone ph-check" aria-hidden="true"></i>'
                    }

                </button>


                ${
                    showDelete
                        ? `
                            <button
                                type="button"
                                class="small-button"
                                onclick="deleteExam(${Number(exam.id)})"
                                title="Excluir prova">

                                <i class="ph-duotone ph-trash" aria-hidden="true"></i>

                            </button>
                        `
                        : ""
                }

            </div>
        `;
    }


    function renderExams() {

        const list =
            document.getElementById(
                "examList"
            );


        if (!list) return;


        const exams =
            [...getExams()]
                .sort(
                    (a, b) =>
                        String(a.date)
                            .localeCompare(
                                String(b.date)
                            )
                );


        if (exams.length === 0) {

            list.innerHTML =
                emptyMessage(
                    '<i class="ph-duotone ph-exam" aria-hidden="true"></i>',
                    "Nenhuma prova cadastrada",
                    "Adicione uma prova para começar."
                );

            return;
        }


        list.innerHTML =
            exams
                .map(exam =>
                    renderExamPreview(
                        exam,
                        true
                    )
                )
                .join("");
    }


    function toggleExam(id) {

        const exams =
            getExams();


        const exam =
            exams.find(
                item =>
                    Number(item.id) ===
                    Number(id)
            );


        if (!exam) return;


        exam.completed =
            !exam.completed;


        if (exam.completed) {

            exam.completedAt =
                new Date().toISOString();

        } else {

            delete exam.completedAt;
        }


        saveExams(exams);

        updateEverything();
    }


    window.toggleExam =
        toggleExam;


    function deleteExam(id) {

        if (
            !confirm(
                "Deseja realmente excluir esta prova?"
            )
        ) {
            return;
        }


        const exams =
            getExams().filter(
                exam =>
                    Number(exam.id) !==
                    Number(id)
            );


        saveExams(exams);

        updateEverything();
    }


    window.deleteExam =
        deleteExam;


    
    function getSubjectProgress(subjectName) {
        const subjectTasks = getTasks().filter(task => String(task.subject || "").toLowerCase() === String(subjectName).toLowerCase());
        const notes = getContentsForSubject(subjectName);
        const completedTasks = subjectTasks.filter(task => task.completed).length;
        const totalUnits = subjectTasks.length + notes.length;
        if (!totalUnits) return 0;
        // Cada tarefa concluída e cada conteúdo registrado contam como uma unidade.
        // O percentual não presume domínio do assunto; mede organização/registro de estudo.
        return Math.round(((completedTasks + notes.length) / totalUnits) * 100);
    }



    function renderSubjects() {

        const grid =
            document.getElementById(
                "subjectsGrid"
            );


        if (!grid) return;

        const searchInput = document.getElementById("subjectSearch");
        if (searchInput && searchInput.dataset.ready !== "true") {
            searchInput.dataset.ready = "true";
            searchInput.addEventListener("input", renderSubjects);
        }
        const query = searchInput ? searchInput.value.trim().toLowerCase() : "";
        const visibleSubjects = getAllSubjects().filter(subject => {
            if (!query || subject.name.toLowerCase().includes(query)) return true;
            return getContentsForSubject(subject.name).some(content => [content.topic, content.title, content.text].some(value => String(value || "").toLowerCase().includes(query)));
        });


        grid.innerHTML = `
            <div class="subject-card subject-add-card" role="button" tabindex="0" onclick="promptAddSubject()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();promptAddSubject()}" style="cursor:pointer;display:flex;align-items:center;justify-content:center;min-height:150px;border:2px dashed #cbd5e1;box-shadow:none;">
                <div style="text-align:center"><div style="font-size:32px">＋</div><h3>Adicionar matéria</h3><p>Personalize conforme sua escola</p></div>
            </div>` + (visibleSubjects.length ? visibleSubjects
                .map(
                    (subject, index) => {

                        const progress =
                            getSubjectProgress(
                                subject.name
                            );


                        const contents =
                            getContentsForSubject(
                                subject.name
                            );


                        return `
            <div
                                class="subject-card"
                                data-subject-open="${escapeHTML(subject.name)}"
                                role="button"
                                tabindex="0"
                                style="cursor:pointer;">

                                <div
                                    class="subject-color ${[
                                        "red",
                                        "blue",
                                        "yellow",
                                        "green"
                                    ][index % 4]}">
                                </div>


                                <div class="subject-icon">

                                    ${subjectIconMarkup(subject)}

                                </div>


                                ${subject.className === "custom" ? `<button type="button" class="subject-delete-button" data-delete-custom-subject="${escapeHTML(subject.name)}" aria-label="Excluir matéria ${escapeHTML(subject.name)}" title="Excluir matéria"><i class="ph-duotone ph-trash" aria-hidden="true"></i></button>` : ""}
                                <h3>

                                    ${escapeHTML(
                                        subject.name
                                    )}

                                </h3>


                                <p>

                                    ${
                                        contents.length > 0
                                            ? `${contents.length} conteúdo(s) adicionado(s)`
                                            : "Clique para adicionar conteúdos"
                                    }

                                </p>


                                <div class="progress-info">

                                    <span>
                                        Progresso
                                    </span>

                                    <strong>
                                        ${progress}%
                                    </strong>

                                </div>


                                <div class="progress">

                                    <span
                                        style="width:${progress}%">
                                    </span>

                                </div>

                            </div>
                        `;
                    }
                )
                .join("") : query ? `<p class="feature-empty subject-search-empty">Nenhuma matéria ou anotação encontrada para “${escapeHTML(query)}”.</p>` : "");
        grid.querySelectorAll("[data-delete-custom-subject]").forEach(button => button.addEventListener("click", event => {
            event.stopPropagation(); deleteCustomSubject(button.dataset.deleteCustomSubject);
        }));
        grid.querySelectorAll("[data-subject-open]").forEach(card => {
            card.addEventListener("click", () => showSubjectModal(card.dataset.subjectOpen));
            card.addEventListener("keydown", event => {
                if (event.key === "Enter" || event.key === " ") { event.preventDefault(); showSubjectModal(card.dataset.subjectOpen); }
            });
        });
    }


    function confirmDeleteCustomSubject(subjectName) {
        const custom = getCustomSubjects();
        const subject = custom.find(item => String(item.name).toLocaleLowerCase("pt-BR") === String(subjectName).toLocaleLowerCase("pt-BR"));
        if (!subject) return;
        const linkedTasks = getTasks().filter(item => item.subject === subject.name).length;
        const linkedExams = getExams().filter(item => item.subject === subject.name).length;
        const linkedNotes = getContentsForSubject(subject.name).length;
        openModal("Excluir matéria", `
            <div class="cs-mini-dialog">
                <div class="cs-mini-dialog-icon danger"><i class="ph-duotone ph-trash" aria-hidden="true"></i></div>
                <h3>Excluir ${escapeHTML(subject.name)}?</h3>
                <p>Esta matéria será retirada da sua lista. Seus registros continuarão salvos.</p>
                <div class="cs-linked-summary">
                    <span>${linkedTasks} tarefa(s)</span><span>${linkedExams} prova(s)</span><span>${linkedNotes} conteúdo(s)</span>
                </div>
                <div class="cs-mini-actions">
                    <button type="button" class="btn-secondary" id="cancelDeleteSubject">Cancelar</button>
                    <button type="button" class="btn-primary cs-danger-action" id="confirmDeleteSubject"><i class="ph-duotone ph-trash"></i> Excluir matéria</button>
                </div>
            </div>`);
        const modalContent = document.querySelector("#modal .modal-content");
        if (modalContent) modalContent.classList.add("cs-compact-modal");
        document.getElementById("cancelDeleteSubject")?.addEventListener("click", closeModal);
        document.getElementById("confirmDeleteSubject")?.addEventListener("click", () => {
            const restore = {
                [STORAGE.subjects]: JSON.stringify(getStorage(STORAGE.subjects, [])),
                [STORAGE.subjectContents]: JSON.stringify(getSubjectContents()),
                [STORAGE.tasks]: JSON.stringify(getTasks()),
                [STORAGE.exams]: JSON.stringify(getExams())
            };
            pushUndo("exclusão da matéria", restore);
            setStorage(STORAGE.subjects, custom.filter(item => item !== subject));
            closeModal();
            renderSubjects(); updateEverything();
            comfortToast("Matéria excluída. Seus registros foram preservados.", { undo: undoLastAction });
        });
    }

    function deleteCustomSubject(subjectName) {
        confirmDeleteCustomSubject(subjectName);
    }

    window.promptAddSubject = function () {
        openModal("Adicionar matéria", `
            <form id="addCustomSubjectForm" class="cs-mini-dialog">
                <div class="cs-mini-dialog-icon"><i class="ph-duotone ph-book-open" aria-hidden="true"></i></div>
                <h3>Uma nova matéria</h3>
                <p>Adicione uma matéria para organizar seus estudos.</p>
                <label for="customSubjectName">Nome da matéria</label>
                <input id="customSubjectName" name="name" type="text" maxlength="50" placeholder="Ex.: Filosofia" autocomplete="off" required>
                <div class="cs-mini-actions">
                    <button type="button" class="btn-secondary" id="cancelAddSubject">Cancelar</button>
                    <button type="submit" class="btn-primary"><i class="ph-duotone ph-plus"></i> Adicionar</button>
                </div>
            </form>`);
        const modalContent = document.querySelector("#modal .modal-content");
        if (modalContent) modalContent.classList.add("cs-compact-modal");
        document.getElementById("cancelAddSubject")?.addEventListener("click", closeModal);
        const input = document.getElementById("customSubjectName");
        input?.focus();
        document.getElementById("addCustomSubjectForm")?.addEventListener("submit", event => {
            event.preventDefault();
            const name = input?.value || "";
            if (addCustomSubject(name)) {
                closeModal(); renderSubjects(); comfortToast("Matéria adicionada com sucesso!");
            }
        });
    };

    window.editSubjectContent = function (subjectName, contentId) {
        const item = getContentsForSubject(subjectName).find(c => Number(c.id) === Number(contentId));
        if (!item) return;
        openModal("Editar conteúdo", `<form id="editSubjectContentForm" class="modal-form">
            <label for="editSubjectTopic">Tópico (opcional)</label><input id="editSubjectTopic" type="text" maxlength="100" value="${escapeHTML(item.topic || "")}" placeholder="Ex.: Capítulo 2">
            <label for="editSubjectTitle">Título / assunto</label><input id="editSubjectTitle" type="text" maxlength="120" value="${escapeHTML(item.title || "Anotação")}" required>
            <label for="editSubjectText">Anotações</label><textarea id="editSubjectText" rows="6" maxlength="10000" required>${escapeHTML(item.text || "")}</textarea>
            <label class="checkbox-label"><input id="editSubjectImportant" type="checkbox"${item.important ? " checked" : ""}> Marcar como importante para revisar</label>
            <label for="editSubjectFiles">Adicionar mais PDFs ou fotos</label><input id="editSubjectFiles" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,application/pdf,image/png,image/jpeg,image/webp,image/gif" multiple>
            <small>Arquivos atuais serão mantidos. Com o armazenamento seguro, o total pode chegar a 20 MB.</small>
            <button type="submit" class="btn-primary">Salvar alterações</button></form>`);
        const form = document.getElementById("editSubjectContentForm");
        form?.addEventListener("submit", async event => {
            event.preventDefault();
            const title = document.getElementById("editSubjectTitle").value.trim();
            const text = document.getElementById("editSubjectText").value.trim();
            const selectedFiles = Array.from(document.getElementById("editSubjectFiles").files || []);
            if (comfortHasInappropriateLanguage([title, text].join(" "))) { comfortToast("Revise o texto: encontramos palavras inadequadas.", { type: "error" }); return; }
            try { await validateAttachmentFiles(selectedFiles); }
            catch (error) { comfortNotify(error.message || "Não foi possível reconhecer um dos arquivos."); return; }
            const currentFiles = Array.isArray(item.files) ? item.files : [];
            const currentBytes = currentFiles.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
            const newBytes = selectedFiles.reduce((sum, file) => sum + file.size, 0);
            const cloudStorageAvailable = Boolean(window.comfortAttachmentStorageReady && window.comfortAttachmentStorageReady());
            if (selectedFiles.some(file => file.size > 10 * 1024 * 1024) || currentBytes + newBytes > 20 * 1024 * 1024) { comfortNotify("Cada arquivo pode ter até 10 MB e este conteúdo pode somar até 20 MB."); return; }
            if (!cloudStorageAvailable && currentBytes + newBytes > 900 * 1024) { comfortNotify("Para anexos acima de 900 KB, entre na sua conta e configure o armazenamento de anexos com conexão à internet."); return; }
            Promise.all(selectedFiles.map(file => window.comfortPrepareAttachmentFile
                ? window.comfortPrepareAttachmentFile(file, "materias-" + subjectName + "-" + contentId)
                : new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: reader.result }); reader.onerror = reject; reader.readAsDataURL(file); }))).then(newFiles => {
                const fallbackBytes = currentFiles.concat(newFiles).filter(file => file.dataUrl).reduce((sum, file) => sum + (Number(file.size) || 0), 0);
                if (fallbackBytes > 900 * 1024) throw new Error("Sem o Storage, os anexos locais deste conteúdo podem somar até 900 KB.");
                const updated = updateSubjectContent(subjectName, contentId, {
                    topic: document.getElementById("editSubjectTopic").value.trim(),
                    title: title,
                    text: text,
                    important: document.getElementById("editSubjectImportant").checked,
                    files: currentFiles.concat(newFiles)
                });
                if (newFiles.some(file => file.storagePending)) comfortNotify("Conteúdo atualizado neste aparelho. O armazenamento de anexos não aceitou um arquivo; confira a configuração do Supabase.");
                return updated;
            }).catch(error => comfortNotify(error && error.message ? error.message : "Não foi possível ler um dos arquivos."));
        });
    };

    window.generateSubjectReview = function (subjectName, contentId) {
        const item = getContentsForSubject(subjectName).find(c => Number(c.id) === Number(contentId));
        if (!item) return;
        const text = String(item.text || "").trim();
        if (!text) { comfortNotify("Adicione anotações antes de gerar uma revisão."); return; }
        const sentences = text.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
        const questions = sentences.slice(0, 8).map((sentence, i) => `<div style="padding:10px 0;border-bottom:1px solid #e5e7eb"><strong>Pergunta ${i+1}:</strong> Explique com suas palavras: “${escapeHTML(sentence)}”<details style="margin-top:6px"><summary>Ver resposta-base</summary><p>${escapeHTML(sentence)}</p></details></div>`).join("");
        openModal("Revisão: " + (item.title || subjectName), `<p>Esta revisão foi criada a partir das anotações salvas. Confira as respostas com o material da aula.</p><h3>Resumo</h3><p style="white-space:pre-wrap">${escapeHTML(text)}</p><h3 style="margin-top:16px">Perguntas para revisar</h3>${questions || "Não há texto suficiente."}<button type="button" class="btn-primary" onclick="window.print()">Imprimir / salvar em PDF</button>`);
    };

    window.showSubjectModal =
        showSubjectModal;


    function showSubjectModal(
        subjectName
    ) {

        const subject =
            getSubject(subjectName);


        const contents =
            getContentsForSubject(
                subjectName
            );


        const tasks =
            getTasks().filter(
                task =>
                    String(task.subject)
                        .toLowerCase() ===
                    String(subjectName)
                        .toLowerCase()
            );


        const exams =
            getExams().filter(
                exam =>
                    String(exam.subject)
                        .toLowerCase() ===
                    String(subjectName)
                        .toLowerCase()
            );


        const progress =
            getSubjectProgress(
                subjectName
            );


        openModal(
            subject.name,

            `
                <div>

                    <div
                        style="
                            text-align:center;
                            margin-bottom:20px;
                        ">

                        <div class="subject-modal-icon">

                            ${subjectIconMarkup(subject)}

                        </div>

                        <h3>
                            ${escapeHTML(
                                subject.name
                            )}
                        </h3>

                        <p>
                            Progresso:
                            <strong>
                                ${progress}%
                            </strong>
                        </p>

                    </div>


                    <form id="subjectContentForm" class="modal-form">
                        <label for="subjectContentTopic">Tópico (opcional)</label>
                        <input type="text" id="subjectContentTopic" maxlength="100" placeholder="Ex.: Capítulo 2">
                        <label for="subjectContentTitle">Título / assunto</label>
                        <input type="text" id="subjectContentTitle" placeholder="Ex.: Ligações químicas" required>
                        <label for="subjectContentInput">Anotações do conteúdo</label>
                        <textarea id="subjectContentInput" rows="5" placeholder="Escreva o que aprendeu na aula..." required></textarea>
                        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="subjectContentImportant"> Marcar como importante para revisar</label>
                        <label for="subjectContentFiles">Anexar PDF ou fotos (até 10 MB por arquivo)</label>
                        <input type="file" id="subjectContentFiles" accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,application/pdf,image/png,image/jpeg,image/webp,image/gif" multiple>
                        <p style="font-size:12px;color:#718096">Com armazenamento seguro configurado, fotos e PDFs ficam disponíveis nos seus outros aparelhos. Sem ele, o modo local aceita até 900 KB por conteúdo.</p>
                        <button type="submit" class="btn-primary">＋ Salvar conteúdo</button>
                    </form>


                    <div
                        style="
                            margin-top:20px;
                        ">

                        <h4>
                            <i class="ph-duotone ph-notebook" aria-hidden="true"></i> Conteúdos
                        </h4>

                        ${contents.length ? '<label for="subjectContentSearch" class="subject-search-label">Buscar anotações</label><input type="search" id="subjectContentSearch" class="subject-content-search" placeholder="Pesquise por tópico, título ou texto">' : ''}


                        ${
                            contents.length === 0

                                ? `
                                    <p>
                                        Nenhum conteúdo
                                        adicionado ainda.
                                    </p>
                                `

                                : contents
                                    .map(
                                        content => `
                                            <article class="subject-note-card" data-note-search="${escapeHTML([content.topic, content.title, content.text, subjectName, ...(Array.isArray(content.files) ? content.files.map(file => file.name) : [])].join(" ").toLowerCase())}"
                                                style="
                                                    display:flex;
                                                    align-items:center;
                                                    justify-content:space-between;
                                                    gap:10px;
                                                    padding:10px 0;
                                                    border-bottom:1px solid var(--aurora-border);
                                                ">

                                                <div style="flex:1;min-width:0">
                                                    <div class="subject-note-heading"><strong>${content.important ? '<i class="ph-duotone ph-star" aria-hidden="true"></i> ' : '<i class="ph-duotone ph-book-open-text" aria-hidden="true"></i> '}${escapeHTML(content.title || content.text || 'Anotação')}</strong><span class="subject-note-date">${content.updatedAt ? new Date(content.updatedAt).toLocaleDateString('pt-BR') : ''}</span></div>
                                                    ${content.topic ? `<small class="subject-note-topic">${escapeHTML(content.topic)}</small>` : ''}
                                                    <p class="subject-note-preview">${escapeHTML(content.text || '')}</p>
                                                    ${(content.files || []).map((file,index) => `<div class="subject-attachment-chip"><button type="button" class="small-button" data-subject-attachment="${escapeHTML(subjectName)}" data-content-id="${Number(content.id)}" data-file-index="${index}">${escapeHTML(file.name||"Anexo")}</button></div>`).join('')}
                                                    <div class="subject-note-actions">
                                                      <button type="button" class="small-button" data-subject-action="favorite" data-subject="${escapeHTML(subjectName)}" data-content-id="${Number(content.id)}" aria-label="${content.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}"><i class="ph ${content.favorite ? 'ph-bookmark-simple-fill' : 'ph-bookmark-simple'}"></i> ${content.favorite ? 'Favorito' : 'Favoritar'}</button>
                                                      <button type="button" class="small-button" data-subject-action="duplicate" data-subject="${escapeHTML(subjectName)}" data-content-id="${Number(content.id)}"><i class="ph-duotone ph-copy"></i> Duplicar</button>
                                                      <button type="button" class="small-button" data-subject-action="edit" data-subject="${escapeHTML(subjectName)}" data-content-id="${Number(content.id)}"><i class="ph-duotone ph-pencil-simple"></i> Editar</button>
                                                      <button type="button" class="small-button" data-subject-action="review" data-subject="${escapeHTML(subjectName)}" data-content-id="${Number(content.id)}"><i class="ph-duotone ph-brain"></i> Revisar</button>
                                                    </div>
                                                </div>
                                                <button type="button" class="small-button" data-subject-action="delete" data-subject="${escapeHTML(subjectName)}" data-content-id="${Number(content.id)}" aria-label="Excluir conteúdo"><i class="ph-duotone ph-trash" aria-hidden="true"></i></button>

                                            </article>
                                        `
                                    )
                                    .join("")
                        }

                    </div>


                    <div
                        style="
                            margin-top:20px;
                        ">

                        <p>
                            <i class="ph-duotone ph-check-square" aria-hidden="true"></i>
                            ${
                                tasks.length
                            }
                            tarefa(s)
                        </p>

                        <p>
                            <i class="ph-duotone ph-exam" aria-hidden="true"></i>
                            ${
                                exams.length
                            }
                            prova(s)
                        </p>

                    </div>

                </div>
            `
        );


        const form =
            document.getElementById(
                "subjectContentForm"
            );

        if (modalBody && modalBody.dataset.subjectActionHandler !== "true") {
            modalBody.dataset.subjectActionHandler = "true";
            modalBody.addEventListener("click", event => {
                const button = event.target.closest("[data-subject-action]");
                if (!button) return;
                const name = button.dataset.subject;
                const id = Number(button.dataset.contentId);
                if (button.dataset.subjectAction === "edit") window.editSubjectContent(name, id);
                if (button.dataset.subjectAction === "review") window.generateSubjectReview(name, id);
                if (button.dataset.subjectAction === "delete") window.deleteSubjectContent(name, id);
                if (button.dataset.subjectAction === "favorite") window.toggleSubjectFavorite(name, id);
                if (button.dataset.subjectAction === "duplicate") window.duplicateSubjectContent(name, id);
            });
        }

        const searchInput = document.getElementById("subjectContentSearch");
        if (searchInput) searchInput.addEventListener("input", () => {
            const normalize = value => String(value || "").trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const query = normalize(searchInput.value);
            document.querySelectorAll(".subject-note-card").forEach(note => {
                note.hidden = Boolean(query) && !normalize(note.dataset.noteSearch || "").includes(query);
            });
        });


        if (!form) return;

        // Rascunho local por matéria: recupera o texto se o modal for fechado sem salvar.
        const draftKey = "comfortSubjectDraft:" + subjectName;
        try {
            const draft = JSON.parse(localStorage.getItem(draftKey) || "null");
            if (draft && typeof draft === "object") {
                document.getElementById("subjectContentTopic").value = draft.topic || "";
                document.getElementById("subjectContentTitle").value = draft.title || "";
                document.getElementById("subjectContentInput").value = draft.text || "";
                document.getElementById("subjectContentImportant").checked = Boolean(draft.important);
            }
        } catch (_) { /* rascunho inválido não impede abrir o caderno */ }
        const saveDraft = () => {
            try {
                localStorage.setItem(draftKey, JSON.stringify({
                    topic: document.getElementById("subjectContentTopic").value,
                    title: document.getElementById("subjectContentTitle").value,
                    text: document.getElementById("subjectContentInput").value,
                    important: document.getElementById("subjectContentImportant").checked,
                    savedAt: new Date().toISOString()
                }));
            } catch (error) { console.warn("ComfortStudy: não foi possível salvar o rascunho local.", error); }
        };
        ["subjectContentTopic", "subjectContentTitle", "subjectContentInput", "subjectContentImportant"].forEach(id => {
            const field = document.getElementById(id);
            field?.addEventListener("input", saveDraft);
            field?.addEventListener("change", saveDraft);
        });

            form.addEventListener(
            "submit",
            async event => {

                event.preventDefault();
                const saveButton = form.querySelector("[type='submit']");
                if (saveButton?.disabled) return;
                if (saveButton) { saveButton.disabled = true; saveButton.dataset.originalText = saveButton.textContent; saveButton.textContent = "Salvando..."; }

                const input =
                    document.getElementById(
                        "subjectContentInput"
                    );


                const topic = document.getElementById("subjectContentTopic").value.trim();
                const title = document.getElementById("subjectContentTitle").value.trim();
                const content = input.value.trim();
                const fileInput = document.getElementById("subjectContentFiles");
                const files = Array.from(fileInput.files || []);
                if (!title || !content) { if (saveButton) { saveButton.disabled = false; saveButton.textContent = saveButton.dataset.originalText || "＋ Salvar conteúdo"; } comfortToast("Preencha o título e as anotações.", { type: "info" }); return; }
                if (comfortHasInappropriateLanguage([topic, title, content].join(" "))) { if (saveButton) { saveButton.disabled = false; saveButton.textContent = saveButton.dataset.originalText || "＋ Salvar conteúdo"; } comfortToast("Revise o texto: encontramos palavras inadequadas.", { type: "error" }); return; }
                try { await validateAttachmentFiles(files); }
                catch (error) { if (saveButton) { saveButton.disabled = false; saveButton.textContent = saveButton.dataset.originalText || "＋ Salvar conteúdo"; } comfortToast(error.message || "Não foi possível reconhecer um dos arquivos.", { type: "error" }); return; }
                const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
                const cloudStorageAvailable = Boolean(window.comfortAttachmentStorageReady && window.comfortAttachmentStorageReady());
                if (files.some(file => file.size > 10 * 1024 * 1024) || totalBytes > 20 * 1024 * 1024) { if (saveButton) { saveButton.disabled = false; saveButton.textContent = saveButton.dataset.originalText || "＋ Salvar conteúdo"; } comfortToast("Cada arquivo pode ter até 10 MB e os anexos podem somar até 20 MB.", { type: "info" }); return; }
                if (!cloudStorageAvailable && totalBytes > 900 * 1024) { if (saveButton) { saveButton.disabled = false; saveButton.textContent = saveButton.dataset.originalText || "＋ Salvar conteúdo"; } comfortToast("Para anexos acima de 900 KB, configure o armazenamento de anexos.", { type: "info" }); return; }
                Promise.all(files.map(file => window.comfortPrepareAttachmentFile
                    ? window.comfortPrepareAttachmentFile(file, "materias-" + subjectName)
                    : new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve({ name: file.name, type: file.type, size: file.size, dataUrl: reader.result }); reader.onerror = reject; reader.readAsDataURL(file); }))).then(fileData => {
                    if (fileData.filter(file => file.dataUrl).reduce((sum, file) => sum + (Number(file.size) || 0), 0) > 900 * 1024) throw new Error("Sem o Storage, os anexos locais podem somar até 900 KB por anotação.");
                    try {
                        addSubjectContent(subjectName, { topic, title, text: content, important: document.getElementById("subjectContentImportant").checked, files: fileData });
                        localStorage.removeItem(draftKey);
                    } catch (saveError) {
                        // Quota local cheia: preserva título e anotações, mesmo que os anexos
                        // precisem ser adicionados novamente depois de ativar o Storage.
                        addSubjectContent(subjectName, { topic, title, text: content, important: document.getElementById("subjectContentImportant").checked, files: [] });
                        localStorage.removeItem(draftKey);
                        renderSubjects();
                        showSubjectModal(subjectName);
                        comfortToast("Conteúdo salvo, mas os anexos não couberam neste aparelho.", { type: "info" });
                        return;
                    }
                    renderSubjects();
                    showSubjectModal(subjectName);
                    if (fileData.some(file => file.storagePending)) comfortToast("Conteúdo salvo neste aparelho; um anexo não foi sincronizado.", { type: "info" });
                    else comfortToast("Conteúdo salvo com sucesso!");
                }).catch(error => comfortToast(error && error.message ? error.message : "Não foi possível ler um dos arquivos.", { type: "error" })).finally(() => { if (saveButton) { saveButton.disabled = false; saveButton.textContent = saveButton.dataset.originalText || "＋ Salvar conteúdo"; } });
                return;


                renderSubjects();

                showSubjectModal(
                    subjectName
                );
            }
        );
    }


   
    function formatStudyTime(
        seconds
    ) {

        seconds =
            Number(seconds) || 0;


        const hours =
            Math.floor(
                seconds / 3600
            );


        const minutes =
            Math.floor(
                (seconds % 3600) /
                60
            );


        if (hours > 0) {

            return `${hours}h ${minutes}min`;
        }


        return `${minutes}min`;
    }


    function getPerformanceData() {

        const tasks =
            getTasks();

        const exams =
            getExams();


        const totalTasks =
            tasks.length;


        const completedTasks =
            tasks.filter(
                task =>
                    task.completed
            ).length;


        const totalExams =
            exams.length;


        const completedExams =
            exams.filter(
                exam =>
                    exam.completed
            ).length;


        const totalActivities =
            totalTasks +
            totalExams;


        const completedActivities =
            completedTasks +
            completedExams;


        const percentage =
            totalActivities === 0
                ? 0
                : Math.round(
                    (
                        completedActivities /
                        totalActivities
                    ) * 100
                );


        return {

            totalTasks,

            completedTasks,

            totalExams,

            completedExams,

            totalActivities,

            completedActivities,

            percentage,

            studySeconds:
                getStudySeconds()

        };
    }


    function getEvolution() {

        const tasks =
            getTasks();

        const exams =
            getExams();


        const completedTasks =
            tasks.filter(
                task =>
                    task.completed &&
                    task.completedAt
            );


        const completedExams =
            exams.filter(
                exam =>
                    exam.completed &&
                    exam.completedAt
            );


        const completed =
            [
                ...completedTasks,
                ...completedExams
            ];


        if (
            completed.length ===
            0
        ) {
            return 0;
        }


        const now =
            Date.now();


        const sevenDays =
            7 *
            24 *
            60 *
            60 *
            1000;


        const recentCompleted =
            completed.filter(
                item => {

                    const completedAt =
                        new Date(
                            item.completedAt
                        ).getTime();


                    return (
                        now -
                            completedAt >=
                            0 &&

                        now -
                            completedAt <=
                            sevenDays
                    );
                }
            ).length;


        return Math.round(
            (
                recentCompleted /
                completed.length
            ) * 100
        );
    }


    function updatePerformance() {

        const data =
            getPerformanceData();


        const performanceTasks =
            document.getElementById(
                "performanceTasks"
            );


        if (performanceTasks) {

            performanceTasks.textContent =
                data.completedActivities;
        }


        const performanceCards =
            document.querySelectorAll(
                ".performance-card"
            );



        if (performanceCards[0]) {

            const strong =
                performanceCards[0]
                    .querySelector(
                        "strong"
                    );


            if (strong) {

                strong.textContent =
                    data.completedActivities;
            }


            const description =
                performanceCards[0]
                    .querySelector("p");


            if (
                description &&
                !description.dataset.customized
            ) {

                description.textContent =
                    `${data.completedTasks} tarefa(s) e ${data.completedExams} prova(s) concluída(s).`;
            }
        }


        

        if (performanceCards[1]) {

            const strong =
                performanceCards[1]
                    .querySelector(
                        "strong"
                    );


            if (strong) {

                strong.textContent =
                    formatStudyTime(
                        data.studySeconds
                    );
            }
        }


        

        if (performanceCards[2]) {

            const strong =
                performanceCards[2]
                    .querySelector(
                        "strong"
                    );


            if (strong) {

                strong.textContent =
                    `+${getEvolution()}%`;
            }
        }



        const subjectList =
            document.getElementById(
                "performanceSubjectList"
            );


        if (!subjectList) return;


        subjectList.innerHTML =
            FIXED_SUBJECTS
                .map(
                    subject => {

                        const progress =
                            getSubjectProgress(
                                subject.name
                            );


                        const subjectTasks = getTasks().filter(task => String(task.subject || "").toLowerCase() === subject.name.toLowerCase());
                        const completed = subjectTasks.filter(task => task.completed).length;
                        const notesCount = getContentsForSubject(subject.name).length;
                        return `
                            <div class="performance-subject-item">
                              <div class="performance-row">
                                <span>${escapeHTML(subject.name)}</span>
                                <div class="performance-bar"><span style="width:${progress}%"></span></div>
                                <strong>${progress}%</strong>
                              </div>
                              <small class="performance-subject-detail">${completed}/${subjectTasks.length} tarefas concluídas · ${notesCount} conteúdo(s) registrado(s)</small>
                            </div>
                        `;
                    }
                )
                .join("");
    }


    
    let timerSeconds =
        25 * 60;

    let timerInterval =
        null;

    let timerRunning = false;

    let pendingStudyLogSeconds = 0;
    let bufferedStudySeconds = 0;
    function persistTimerSeconds(){if(bufferedStudySeconds){saveStudySeconds(getStudySeconds()+bufferedStudySeconds);bufferedStudySeconds=0;}}
    let pendingSubjectStudySeconds = {};
    let activeTimerSubject = "";

    function flushWeeklyStudyLog() {
        if (!pendingStudyLogSeconds) return;
        const log = getStorage("comfortStudyLog", {});
        const day = getTodayString();
        log[day] = (Number(log[day]) || 0) + pendingStudyLogSeconds;
        localStorage.setItem("comfortStudyLog", JSON.stringify(log));
        const subjects = getStorage("comfortStudySubjectLog", {});
        subjects[day] = subjects[day] && typeof subjects[day] === "object" ? subjects[day] : {};
        Object.entries(pendingSubjectStudySeconds).forEach(([subject, seconds]) => {
            subjects[day][subject] = (Number(subjects[day][subject]) || 0) + Number(seconds || 0);
        });
        if (Object.keys(pendingSubjectStudySeconds).length) localStorage.setItem("comfortStudySubjectLog", JSON.stringify(subjects));
        pendingStudyLogSeconds = 0;
        pendingSubjectStudySeconds = {};
        window.dispatchEvent(new Event("comfort-data-updated"));
    }

    function recordWeeklyStudySecond() {
        pendingStudyLogSeconds++;
        if (activeTimerSubject) pendingSubjectStudySeconds[activeTimerSubject] = (pendingSubjectStudySeconds[activeTimerSubject] || 0) + 1;
        if (pendingStudyLogSeconds >= 60) flushWeeklyStudyLog();
    }

    const persistTimer=()=>{persistTimerSeconds();flushWeeklyStudyLog();};
    window.addEventListener("pagehide",persistTimer);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)persistTimer();});


    function updateTimerDisplay() {

        const display =
            document.getElementById(
                "timerDisplay"
            );


        if (!display) return;


        const minutes =
            Math.floor(
                timerSeconds / 60
            );


        const seconds =
            timerSeconds % 60;


        display.textContent =
            `${String(minutes).padStart(
                2,
                "0"
            )}:${String(seconds).padStart(
                2,
                "0"
            )}`;
    }


    function startTimer() {

        if (timerRunning) return;


        if (
            timerSeconds <=
            0
        ) {

            timerSeconds =
                25 * 60;
        }


        timerRunning =
            true;

        activeTimerSubject = document.getElementById("timerStudySubject")?.value || "";


        timerInterval =
            setInterval(
                () => {

                    if (
                        timerSeconds <=
                        0
                    ) {

                        pauseTimer();

                        return;
                    }


                    timerSeconds--;


                    bufferedStudySeconds++;
                    if(bufferedStudySeconds>=5)persistTimerSeconds();
                    recordWeeklyStudySecond();


                    updateTimerDisplay();

                    if(timerSeconds%15===0 && document.body.dataset.activePage==="desempenho")updatePerformance();


                    if (
                        timerSeconds <=
                        0
                    ) {

                        pauseTimer();


                        comfortNotify(
                            "Tempo de estudo concluído! 🎉"
                        );
                    }

                },
                1000
            );
    }


    function pauseTimer() {

        timerRunning =
            false;
        persistTimer();


        if (
            timerInterval !==
            null
        ) {

            clearInterval(
                timerInterval
            );

            timerInterval =
                null;
        }
    }


    function resetTimer() {

        pauseTimer();

        timerSeconds =
            25 * 60;

        updateTimerDisplay();
    }


    const startTimerButton =
        document.getElementById(
            "startTimer"
        );


    const pauseTimerButton =
        document.getElementById(
            "pauseTimer"
        );


    const resetTimerButton =
        document.getElementById(
            "resetTimer"
        );


    if (startTimerButton) {

        startTimerButton.addEventListener(
            "click",
            startTimer
        );
    }


    if (pauseTimerButton) {

        pauseTimerButton.addEventListener(
            "click",
            pauseTimer
        );
    }


    if (resetTimerButton) {

        resetTimerButton.addEventListener(
            "click",
            resetTimer
        );
    }


    document
        .querySelectorAll(
            ".timer-presets button"
        )
        .forEach(button => {

            button.addEventListener(
                "click",
                () => {

                    const time =
                        Number(
                            button.dataset.time
                        );


                    if (
                        !Number.isFinite(
                            time
                        ) ||
                        time <= 0
                    ) {
                        return;
                    }


                    pauseTimer();


                    timerSeconds =
                        time * 60;


                    updateTimerDisplay();
                }
            );
        });


    const calendarNow =
        new Date();


    let currentCalendarYear =
        calendarNow.getFullYear();


    let currentCalendarMonth =
        calendarNow.getMonth();


    function calendarStudyItems(date) {
        const plans=getStorage("comfortStudyPlans",[]).filter(p=>p.date===date).map(p=>({title:p.title||p.subject||"Sessão de estudo",detail:p.subject||"",done:!!p.done,kind:"Sessão"}));
        const weekday=new Date(date+"T12:00:00").getDay();
        const classes=getStorage("comfortClassSchedule",[]).filter(p=>Number(p.day)===weekday).map(p=>({title:p.subject||"Aula",detail:[p.start,p.end].filter(Boolean).join(" – "),kind:"Aula"}));
        return [...classes,...plans];
    }

    function createCalendar() {

        const calendar =
            document.getElementById(
                "calendarDays"
            );


        if (!calendar) return;


        const monthTitle =
            document.getElementById(
                "calendarMonth"
            );


        const firstDay =
            new Date(
                currentCalendarYear,
                currentCalendarMonth,
                1
            );


        const lastDay =
            new Date(
                currentCalendarYear,
                currentCalendarMonth + 1,
                0
            );


        const daysInMonth =
            lastDay.getDate();


        const firstWeekday =
            (
                firstDay.getDay() +
                6
            ) % 7;


        if (monthTitle) {

            let monthName =
                firstDay.toLocaleDateString(
                    "pt-BR",
                    {
                        month: "long",
                        year: "numeric"
                    }
                );


            monthName =
                monthName
                    .charAt(0)
                    .toUpperCase() +
                monthName.slice(1);


            monthTitle.textContent =
                monthName;
        }


        const tasks =
            getTasks();


        const exams =
            getExams();


        let html = "";


        

        const previousLastDay =
            new Date(
                currentCalendarYear,
                currentCalendarMonth,
                0
            ).getDate();


        for (
            let i =
                firstWeekday - 1;
            i >= 0;
            i--
        ) {

            const day =
                previousLastDay -
                i;


            html += `
                <div
                    class="calendar-day other-month">

                    <span>
                        ${day}
                    </span>

                </div>
            `;
        }


       

        for (
            let day = 1;
            day <= daysInMonth;
            day++
        ) {

            const dateString =
                `${currentCalendarYear}-${String(
                    currentCalendarMonth + 1
                ).padStart(
                    2,
                    "0"
                )}-${String(
                    day
                ).padStart(
                    2,
                    "0"
                )}`;


            const dayTasks =
                tasks.filter(
                    task =>
                        task.date ===
                        dateString
                );


            const dayExams =
                exams.filter(
                    exam =>
                        exam.date ===
                        dateString
                );


            const studyItems = calendarStudyItems(dateString);
            const hasTask =
                dayTasks.length >
                0;


            const hasExam =
                dayExams.length >
                0;


            const isToday =
                dateString ===
                getTodayString();


            html += `
                <div
                    class="
                        calendar-day
                        ${isToday ? "today" : ""}
                        ${hasTask ? "has-task" : ""}
                        ${hasExam ? "has-exam" : ""}
                        ${studyItems.length ? "has-study" : ""}
                    "
                    data-date="${dateString}">

                    <span
                        class="calendar-number">

                        ${day}

                    </span>


                    ${
                        hasTask || hasExam || studyItems.length
                            ? `
                                <span
                                    class="calendar-indicators">

                                    ${
                                        hasTask
                                            ? `
                                                <span
                                                    class="calendar-dot task"
                                                    title="${dayTasks.length} tarefa(s)">
                                                </span>
                                            `
                                            : ""
                                    }


                                    ${
                                        hasExam
                                            ? `
                                                <span
                                                    class="calendar-dot exam"
                                                    title="${dayExams.length} prova(s)">
                                                </span>
                                            `
                                            : ""
                                    }

                                    ${studyItems.length ? '<span class="calendar-dot cs-study-dot" title="Aulas e sessões"></span>' : ""}
                                </span>
                            `
                            : ""
                    }


                    ${
                        dayTasks
                            .slice(0, 3)
                            .map(
                                task => `
                                    <span
                                        class="calendar-event task"
                                        title="${escapeHTML(
                                            task.name
                                        )}">

                                        ${escapeHTML(
                                            task.name
                                        )}

                                    </span>
                                `
                            )
                            .join("")
                    }


                    ${
                        dayExams
                            .slice(0, 3)
                            .map(
                                exam => `
                                    <span
                                        class="calendar-event exam"
                                        title="${escapeHTML(
                                            exam.name
                                        )}">

                                        ${escapeHTML(
                                            exam.name
                                        )}

                                    </span>
                                `
                            )
                            .join("")
                    }

                    ${studyItems.slice(0,2).map(item=>`<span class="calendar-event cs-study-event" title="${escapeHTML(item.title)}">${escapeHTML(item.title)}</span>`).join("")}
                </div>
            `;
        }


        

        const totalCells =
            firstWeekday +
            daysInMonth;


        const remaining =
            (
                7 -
                (
                    totalCells %
                    7
                )
            ) % 7;


        for (
            let day = 1;
            day <= remaining;
            day++
        ) {

            html += `
                <div
                    class="calendar-day other-month">

                    <span>
                        ${day}
                    </span>

                </div>
            `;
        }


        calendar.innerHTML =
            html;


        calendar
            .querySelectorAll(
                ".calendar-day:not(.other-month)"
            )
            .forEach(
                dayElement => {

                    dayElement.addEventListener(
                        "click",
                        () => {

                            const date =
                                dayElement.dataset.date;


                            if (date) {

                                showCalendarDay(
                                    date
                                );
                            }
                        }
                    );
                }
            );
    }


    function showCalendarDay(
        date
    ) {

        const tasks =
            getTasks().filter(
                task =>
                    task.date ===
                    date
            );


        const exams =
            getExams().filter(
                exam =>
                    exam.date ===
                    date
            );


        const studyItems=calendarStudyItems(date);
        let content = `
            <div>

                <h3>
                    ${formatDate(date)}
                </h3>
        `;


        if (
            tasks.length === 0 &&
            exams.length === 0 && studyItems.length === 0
        ) {

            content += `
                <p>
                    Nenhum compromisso
                    cadastrada para este dia.
                </p>
            `;

        } else {

            if (
                tasks.length >
                0
            ) {

                content += `
                    <h4>
                        <i class="ph-duotone ph-check-square" aria-hidden="true"></i> Tarefas
                    </h4>
                `;


                tasks.forEach(
                    task => {

                        content += `
                            <div
                                style="
                                    padding:10px 0;
                                    border-bottom:1px solid var(--aurora-border);
                                ">

                                <strong>
                                    ${escapeHTML(
                                        task.name
                                    )}
                                </strong>

                                <p>
                                    ${escapeHTML(
                                        task.subject
                                    )}
                                </p>

                                <small>
                                    ${
                                        task.completed
                                            ? "✓ Concluída"
                                            : "Pendente"
                                    }
                                </small>

                            </div>
                        `;
                    }
                );
            }


            if (
                exams.length >
                0
            ) {

                content += `
                    <h4
                        style="
                            margin-top:20px;
                        ">

                        <i class="ph-duotone ph-exam" aria-hidden="true"></i> Provas

                    </h4>
                `;


                exams.forEach(
                    exam => {

                        content += `
                            <div
                                style="
                                    padding:10px 0;
                                    border-bottom:1px solid var(--aurora-border);
                                ">

                                <strong>
                                    ${escapeHTML(
                                        exam.name
                                    )}
                                </strong>

                                <p>
                                    ${escapeHTML(
                                        exam.subject
                                    )}
                                </p>

                                <small>
                                    ${
                                        exam.completed
                                            ? "✓ Concluída"
                                            : "Pendente"
                                    }
                                </small>

                            </div>
                        `;
                    }
                );
            }
        }


        if(studyItems.length)content += '<h4>Aulas e sessões de estudo</h4>'+studyItems.map(item=>`<div class="cs-calendar-detail"><strong>${escapeHTML(item.title)}</strong><p>${escapeHTML(item.kind+" · "+item.detail)}${item.done?" · Concluída":""}</p></div>`).join("");
        content += `
            </div>
        `;


        openModal(
            `Agenda — ${formatDate(date)}`,
            content
        );
    }


    const previousMonth =
        document.getElementById(
            "previousMonth"
        );


    if (previousMonth) {

        previousMonth.addEventListener(
            "click",
            () => {

                currentCalendarMonth--;


                if (
                    currentCalendarMonth <
                    0
                ) {

                    currentCalendarMonth =
                        11;

                    currentCalendarYear--;
                }


                createCalendar();
            }
        );
    }


    const nextMonth =
        document.getElementById(
            "nextMonth"
        );


    if (nextMonth) {

        nextMonth.addEventListener(
            "click",
            () => {

                currentCalendarMonth++;


                if (
                    currentCalendarMonth >
                    11
                ) {

                    currentCalendarMonth =
                        0;

                    currentCalendarYear++;
                }


                createCalendar();
            }
        );
    }


    
    const calendarAddButton =
        document.getElementById(
            "calendarAddButton"
        );


    if (calendarAddButton) {

        calendarAddButton.addEventListener(
            "click",
            () => {

                openModal(
                    "Adicionar ao calendário",

                    `
                        <div
                            style="
                                display:flex;
                                flex-direction:column;
                                gap:12px;
                            ">

                            <button
                                type="button"
                                class="btn-primary"
                                id="calendarAddTask">

                                 Adicionar tarefa

                            </button>


                            <button
                                type="button"
                                class="btn-secondary"
                                id="calendarAddExam">

                                 Adicionar prova

                            </button>

                        </div>
                    `
                );


                const addTaskButton =
                    document.getElementById(
                        "calendarAddTask"
                    );


                const addExamButton =
                    document.getElementById(
                        "calendarAddExam"
                    );


                if (addTaskButton) {

                    addTaskButton.addEventListener(
                        "click",
                        () => {

                            closeModal();


                            setTimeout(
                                showTaskModal,
                                100
                            );
                        }
                    );
                }


                if (addExamButton) {

                    addExamButton.addEventListener(
                        "click",
                        () => {

                            closeModal();


                            setTimeout(
                                showExamModal,
                                100
                            );
                        }
                    );
                }
            }
        );
    }


   
    function updateNotificationCount() {

        const count =
            document.getElementById(
                "notificationCount"
            );


        if (!count) return;


        const total =
            getNotices().filter(notice => !(notice && (notice.readAt || notice.seenAt))).length;


        count.textContent =
            total;


        count.style.display =
            total > 0
                ? "flex"
                : "none";
    }


    function renderNotices() {

        const container =
            document.getElementById(
                "noticeList"
            );


        const dashboardContainer =
            document.getElementById(
                "dashboardNoticeList"
            );


        const allNotices = getNotices();
        const notices = allNotices.filter(notice => !(notice && (notice.readAt || notice.seenAt)));
        const history = allNotices.filter(notice => notice && (notice.readAt || notice.seenAt));
        const renderNotice = notice => `
            <div class="notice" data-notice-id="${escapeHTML(String(notice.id))}" role="button" tabindex="0" aria-label="Aviso: ${escapeHTML(notice.title)}. Toque para marcar como lido.">
                <i class="ph-duotone ph-bell" aria-hidden="true"></i>
                <div class="notice-copy">
                    <strong>${escapeHTML(notice.title || "Aviso")}</strong>
                    <p>${escapeHTML(notice.message || "")}</p>
                    <small>Toque para marcar como lido</small>
                </div>
                <button type="button" class="notice-delete-button" data-notice-delete="${escapeHTML(String(notice.id))}" aria-label="Excluir aviso" title="Excluir aviso"><i class="ph-duotone ph-trash" aria-hidden="true"></i></button>
            </div>`;
        const renderReadNotice = notice => `
            <div class="notice is-read">
                <i class="ph-duotone ph-check-circle" aria-hidden="true"></i>
                <div class="notice-copy"><strong>${escapeHTML(notice.title || "Aviso")}</strong><p>${escapeHTML(notice.message || "")}</p></div>
                <button type="button" class="notice-delete-button" data-notice-delete="${escapeHTML(String(notice.id))}" aria-label="Excluir aviso" title="Excluir aviso"><i class="ph-duotone ph-trash" aria-hidden="true"></i></button>
            </div>`;


        if (container) {

            container.innerHTML = notices.length
                ? notices.map(renderNotice).join("")
                : emptyMessage('<i class="ph-duotone ph-bell" aria-hidden="true"></i>', "Tudo em dia", "Não há avisos novos para você.");
            if (history.length) {
                container.insertAdjacentHTML("beforeend", '<details class="notice-history"><summary>Histórico (' + history.length + ')</summary><div class="notice-history-list">' + history.slice(0, 30).map(renderReadNotice).join("") + '</div></details>');
            }
        }


        if (dashboardContainer) {

            const latest = notices.slice(0, 3);


            if (
                latest.length ===
                0
            ) {

                dashboardContainer.innerHTML =
                    emptyMessage(
                        '<i class="ph-duotone ph-bell" aria-hidden="true"></i>',
                        "Nenhum aviso",
                        "Você não possui avisos no momento."
                    );

            } else {

                dashboardContainer.innerHTML = latest.map(renderNotice).join("");
            }
        }


        updateNotificationCount();
    }


   
    const newNoticeButton =
        document.getElementById(
            "newNoticeButton"
        );


    if (newNoticeButton) {

        newNoticeButton.addEventListener(
            "click",
            () => {

                openModal(
                    "Novo Aviso",

                    `
                        <form
                            id="noticeForm"
                            class="modal-form">

                            <label
                                for="noticeTitle">

                                Título

                            </label>


                            <input
                                type="text"
                                id="noticeTitle"
                                placeholder="Título do aviso"
                                required
                            >


                            <label
                                for="noticeMessage">

                                Aviso

                            </label>


                            <textarea
                                id="noticeMessage"
                                placeholder="Digite o aviso..."
                                rows="5"
                                required>
                            </textarea>


                            <button
                                type="submit"
                                class="btn-primary">

                                Publicar aviso

                            </button>

                        </form>
                    `
                );


                const form =
                    document.getElementById(
                        "noticeForm"
                    );


                if (form) {

                    form.addEventListener(
                        "submit",
                        event => {

                            event.preventDefault();


                            const title =
                                document
                                    .getElementById(
                                        "noticeTitle"
                                    )
                                    .value
                                    .trim();


                            const message =
                                document
                                    .getElementById(
                                        "noticeMessage"
                                    )
                                    .value
                                    .trim();


                            if (comfortHasInappropriateLanguage([title, message].join(" "))) { comfortToast("Revise o aviso: encontramos palavras inadequadas.", { type: "error" }); return; }
                            if (
                                !title ||
                                !message
                            ) {

                                comfortNotify(
                                    "Preencha todos os campos."
                                );

                                return;
                            }


                            const notices =
                                getNotices();


                            notices.unshift({

                                id: Date.now(),

                                title,

                                message,

                                date:
                                    new Date()
                                        .toISOString()

                            });


                            saveNotices(
                                notices
                            );


                            closeModal();


                            updateEverything();


                            comfortToast("Aviso publicado com sucesso!");
                        }
                    );
                }
            }
        );
    }


   


    /* =========================================================
       NOTIFICAÇÕES DE TAREFAS E PROVAS
       - Pede permissão quando o usuário toca no sino.
       - Avisa 1 dia antes e no dia do vencimento.
       - Evita notificações repetidas usando localStorage.
       - Verifica ao abrir a página, ao voltar para a aba
         e a cada 60 segundos enquanto o site estiver aberto.
    ========================================================= */

    const NOTIFICATION_STORAGE_KEY =
        "comfortSentNotifications";

    function getSentNotifications() {
        const data = getStorage(
            NOTIFICATION_STORAGE_KEY,
            []
        );

        return Array.isArray(data)
            ? data
            : [];
    }


    function saveSentNotifications(list) {
        setStorage(
            NOTIFICATION_STORAGE_KEY,
            list.slice(-300)
        );
    }


    function notificationSupported() {
        return (
            "Notification" in window
        );
    }


    async function requestNotificationPermission() {
        if (!notificationSupported()) {
            comfortNotify(
                "Seu navegador não oferece suporte a notificações."
            );
            return false;
        }

        if (
            Notification.permission ===
            "granted"
        ) {
            return true;
        }

        if (
            Notification.permission ===
            "denied"
        ) {
            comfortNotify(
                "As notificações estão bloqueadas no navegador. Ative-as nas configurações do navegador para receber lembretes."
            );
            return false;
        }

        try {
            const permission =
                await Notification.requestPermission();

            if (
                permission ===
                "granted"
            ) {
                comfortNotify(
                    "Notificações ativadas! Você receberá lembretes de tarefas e provas."
                );

                checkDueDateNotifications();

                return true;
            }

            return false;
        } catch (error) {
            console.error(
                "Não foi possível solicitar permissão para notificações:",
                error
            );

            return false;
        }
    }


    function sendBrowserNotification(
        title,
        body,
        notificationId
    ) {
        if (
            !notificationSupported() ||
            Notification.permission !==
                "granted"
        ) {
            return false;
        }

        const sent =
            getSentNotifications();

        if (
            sent.includes(
                notificationId
            )
        ) {
            return false;
        }

        try {
            const notification =
                new Notification(
                    title,
                    {
                        body,
                        icon:
                            "./icons/icon-192.png",
                        tag:
                            notificationId,
                        renotify: false
                    }
                );

            notification.onclick =
                () => {
                    window.focus();

                    if (
                        notification.close
                    ) {
                        notification.close();
                    }

                    openPage(
                        "calendario"
                    );
                };

            sent.push(
                notificationId
            );

            saveSentNotifications(
                sent
            );

            return true;
        } catch (error) {
            console.error(
                "Erro ao mostrar notificação:",
                error
            );

            return false;
        }
    }


    function checkDueDateNotifications() {
        if (
            !notificationSupported() ||
            Notification.permission !==
                "granted"
        ) {
            return;
        }
        // As preferências novas são atendidas por extras.js, inclusive revisões; evita duplicar os avisos nativos antigos.
        if (localStorage.getItem("comfortReminderSettings")) return;

        const today =
            getTodayString();

        const tasks =
            getTasks().filter(
                task =>
                    task &&
                    task.id != null &&
                    task.date &&
                    !task.completed
            );

        const exams =
            getExams().filter(
                exam =>
                    exam &&
                    exam.id != null &&
                    exam.date &&
                    !exam.completed
            );


        const items = [
            ...tasks.map(
                task => ({
                    ...task,
                    notificationType:
                        "tarefa"
                })
            ),
            ...exams.map(
                exam => ({
                    ...exam,
                    notificationType:
                        "prova"
                })
            )
        ];


        items.forEach(
            item => {
                const days =
                    getDaysUntil(
                        item.date
                    );

                if (
                    days !== 0 &&
                    days !== 1
                ) {
                    return;
                }

                const prefix =
                    item.notificationType ===
                    "prova"
                        ? "Prova"
                        : "Tarefa";

                const when =
                    days === 0
                        ? "É hoje!"
                        : "É amanhã!";

                const title =
                    `${prefix}: ${item.name}`;

                const body =
                    `${when} ${item.subject ? `Matéria: ${item.subject}. ` : ""}Data: ${formatDate(item.date)}.`;

                const notificationId =
                    `comfort-${item.notificationType}-${item.id}-${days}`;

                sendBrowserNotification(
                    title,
                    body,
                    notificationId
                );
            }
        );
    }


    window.enableComfortNotifications =
        requestNotificationPermission;

    window.checkComfortNotifications =
        checkDueDateNotifications;


    /* Verifica ao abrir/voltar para o site. */
    document.addEventListener(
        "visibilitychange",
        () => {
            if (
                document.visibilityState ===
                "visible"
            ) {
                checkDueDateNotifications();
            }
        }
    );


    window.addEventListener(
        "focus",
        checkDueDateNotifications
    );


    /* Verificação periódica enquanto o site estiver aberto. */
    setInterval(
        checkDueDateNotifications,
        60 * 1000
    );


    const notificationButton =
        document.getElementById(
            "notificationButton"
        );

    function deleteNotice(event) {
        const button = event.target.closest("[data-notice-delete]");
        if (!button) return false;
        event.preventDefault(); event.stopPropagation();
        const notices = getNotices();
        const removed = notices.find(item => String(item.id) === String(button.dataset.noticeDelete));
        if (!removed) return true;
        pushUndo("exclusão do aviso", { [STORAGE.notices]: JSON.stringify(notices) });
        saveNotices(notices.filter(item => String(item.id) !== String(removed.id)));
        renderNotices();
        comfortToast("Aviso excluído.", { undo: undoLastAction });
        return true;
    }

    function markNoticeAsRead(event) {
        if (deleteNotice(event)) return;
        const card = event.target.closest(".notice[data-notice-id]");
        if (!card) return;
        const notices = getNotices();
        const notice = notices.find(item => String(item.id) === String(card.dataset.noticeId));
        if (!notice || notice.readAt || notice.seenAt) return;
        notice.readAt = new Date().toISOString();
        saveNotices(notices);
        renderNotices();
    }

    ["noticeList", "dashboardNoticeList"].forEach(id => {
        const host = document.getElementById(id);
        host?.addEventListener("click", markNoticeAsRead);
        host?.addEventListener("keydown", event => {
            if (event.key !== "Enter" && event.key !== " ") return;
            const card = event.target.closest(".notice[data-notice-id]");
            if (!card) return;
            event.preventDefault();
            markNoticeAsRead(event);
        });
    });
    window.addEventListener("comfort-notices-updated", renderNotices);


    if (notificationButton) {

        notificationButton.addEventListener(
            "click",
            () => {
                openPage(
                    "avisos"
                );
            }
        );
    }


    
    function updateEverything() {

        renderTasks();

        renderExams();

        renderSubjects();

        renderNotices();

        createCalendar();

        updateDashboard();

        updatePerformance();

        updateTimerDisplay();

        renderProfile();
        window.dispatchEvent(new Event("comfort-data-updated"));
    }


   

    window.addEventListener("comfort-cloud-data", updateEverything);
    window.addEventListener("comfort-cloud-ready", () => { if (window.comfortSyncStatus?.state !== "error") updateLoggedUser(); });

    const initialActivePage =
        document.querySelector(
            ".page-section.active-page"
        );


    if (initialActivePage) {

        const page =
            initialActivePage.id.replace(
                "page-",
                ""
            );


        openPage(
            page,
            false
        );

    } else {

        openPage(
            "dashboard",
            false
        );
    }


    

    const activeFilter =
        document.querySelector(
            ".filter.active"
        );


    if (!activeFilter) {

        const allFilter =
            document.querySelector(
                '.filter[data-filter="all"]'
            );


        if (allFilter) {

            allFilter.classList.add(
                "active"
            );
        }
    }


    renderTasks();

    renderExams();

    renderSubjects();

    renderNotices();

    createCalendar();

    updateDashboard();

    updatePerformance();

    updateTimerDisplay();

    initializeProfileSettings();
    renderProfile();

    /*
     * Faz uma verificação inicial. Se a permissão ainda
     * não foi concedida, nenhuma janela será aberta.
     */
    checkDueDateNotifications();


    /* =========================================================
       CONTA / SESSÃO
       ========================================================= */
    function getSessionUser() {
        try {
            return JSON.parse(localStorage.getItem("comfortAuthUser")) || { name: "Estudante", email: "" };
        } catch {
            return { name: "Estudante", email: "" };
        }
    }

    function updateLoggedUser() {
        const user = getSessionUser();
        document.querySelectorAll(".user-info .name, .profile-info h2").forEach(el => {
            if (el.classList.contains("name") || el.closest(".user-info")) el.textContent = user.name || "Estudante";
        });
        const profileEmail = document.querySelector(".profile-info p");
        if (profileEmail && user.email) profileEmail.textContent = user.email;

        const profileArea = document.querySelector(".profile-info");
        if (profileArea && !document.getElementById("logoutButton")) {
            const btn = document.createElement("button");
            btn.id = "logoutButton";
            btn.className = "btn-secondary";
            btn.style.marginLeft = "8px";
            btn.textContent = "Sair";
            btn.addEventListener("click", async () => {
                btn.disabled = true;
                try {
                    if (typeof window.comfortCloudFlush === "function") {
                        pauseTimer();
                        const synced = await window.comfortCloudFlush();
                        if (!synced) {
                            comfortNotify("Não consegui confirmar a sincronização. Verifique a conexão e tente sair novamente para evitar perder alterações recentes.");
                            btn.disabled = false;
                            return;
                        }
                    }
                    if (window.comfortAuth && window.comfortAuth.currentUser) await window.comfortAuth.signOut();
                    if (typeof window.comfortClearLocalUserData === "function" && !window.comfortClearLocalUserData()) {
                        throw new Error("Há alterações aguardando sincronização; os dados locais foram mantidos.");
                    }
                    location.replace("index.html");
                } catch (error) {
                    console.error("ComfortStudy: erro ao sair", error);
                    comfortNotify("Não foi possível encerrar e limpar esta sessão com segurança. Verifique a conexão e tente novamente.");
                    if (window.comfortAuth && !window.comfortAuth.currentUser) location.replace("index.html");
                    else btn.disabled = false;
                }
            });
            profileArea.appendChild(btn);
        }
    }

    updateLoggedUser();

    /* =========================================================
       REGISTRO PWA
       ========================================================= */
    if ("serviceWorker" in navigator) {
        window.addEventListener("load", async () => {
            try {
                const registration = await navigator.serviceWorker.register("./service-worker.js", { scope: "./" });
                console.log("ComfortStudy PWA ativo:", registration.scope);
            } catch (error) {
                console.error("Erro ao registrar o PWA:", error);
            }
        });
    }

});
