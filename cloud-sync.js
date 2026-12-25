/* Sincronização por conta. Cada usuário acessa os próprios dados. */
(function () {
  const KEYS = [
    "comfortTasks", "comfortTaskFiles", "comfortExams", "comfortNotices", "comfortStudySeconds",
    "comfortStudyLog", "comfortSubjectContents", "comfortSubjects", "comfortProfile",
    "comfortWeeklyGoal", "comfortClassSchedule", "comfortStudyPlans", "comfortFlashcards", "comfortGrades",
    "comfortStudyDiary", "comfortAppearance", "comfortTheme", "comfortQuizQuestions", "comfortQuizResults", "comfortPdfAnnotations",
    "comfortDailyGoalMinutes", "comfortStudySubjectLog", "comfortReminderSettings", "comfortStudyReaderFiles", "comfortOfficialGrades", "comfortOfficialNotes", "comfortMonthlyGoalMinutes"
  ];
  const LOCAL_ONLY_KEYS = ["comfortStudyNotifications", "comfortNotificationSent", "comfortSyncPendingKeys"];
  const PENDING_KEY = "comfortSyncPendingKeys";
  let activeUid = null;
  let hydrating = false;
  let pendingKeys = new Set();
  const timers = new Map();
  let resolveReady;
  window.comfortCloudReady = new Promise(resolve => { resolveReady = resolve; });
  const originalSet = localStorage.setItem.bind(localStorage);
  const originalGet = localStorage.getItem.bind(localStorage);
  const originalRemove = localStorage.removeItem.bind(localStorage);
  const safeParse = value => { try { return JSON.parse(value); } catch (_) { return value; } };
  const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
  const LOCAL_ATTACHMENT_BYTES = 700 * 1024;
  const allowedTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"]);
  const signatureTypes = {
    "application/pdf": bytes => Array.from(bytes.slice(0, 1024), byte => String.fromCharCode(byte)).join("").includes("%PDF-"),
    "image/png": bytes => bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte),
    "image/jpeg": bytes => bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255,
    "image/gif": bytes => bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(Array.from(bytes.slice(0, 6), byte => String.fromCharCode(byte)).join("")),
    "image/webp": bytes => bytes.length >= 12 && Array.from(bytes.slice(0, 4), byte => String.fromCharCode(byte)).join("") === "RIFF" && Array.from(bytes.slice(8, 12), byte => String.fromCharCode(byte)).join("") === "WEBP"
  };
  // Supabase Storage substitui exclusivamente o Firebase Storage.
  // O Firebase Auth continua sendo a identidade dos estudantes.
  const SUPABASE_URL = "https://qcferdvpdtiernawkojm.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_5jd7_1RyY65fLm9TWsRLqw_X3ggp2i_";
  const SUPABASE_BUCKET = "comfortstudy-attachments";
  const SUPABASE_FUNCTION = SUPABASE_URL + "/functions/v1/comfort-attachments";

  const storageReady = uid => Boolean(
    SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY && uid &&
    window.comfortAuth && window.comfortAuth.currentUser &&
    window.comfortAuth.currentUser.uid === uid && navigator.onLine !== false
  );

  async function supabaseStorageRequest(action, options) {
    const user = window.comfortAuth && window.comfortAuth.currentUser;
    if (!user) throw new Error("Entre na sua conta para acessar os anexos.");
    const token = await user.getIdToken();
    const headers = {
      "apikey": SUPABASE_PUBLISHABLE_KEY,
      "Authorization": "Bearer " + token
    };
    const init = { method: "POST", headers: headers };
    if (options && options.file) {
      const form = new FormData();
      form.append("action", action);
      form.append("path", options.path || "");
      form.append("file", options.file, options.file.name || "arquivo");
      init.body = form;
    } else {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify({ action: action, path: options && options.path || "" });
    }
    const response = await fetch(SUPABASE_FUNCTION, init);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Não foi possível acessar o armazenamento de anexos.");
    return result;
  };

  window.comfortAttachmentStorageReady = () => storageReady(activeUid);

  async function inspectAttachmentType(file) {
    if (!file || typeof file.slice !== "function" || !file.size) return "";
    let bytes;
    try {
      const header = file.slice(0, 1024);
      const buffer = header.arrayBuffer
        ? await header.arrayBuffer()
        : await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsArrayBuffer(header);
          });
      bytes = new Uint8Array(buffer);
    } catch (_) { return ""; }
    for (const [type, matches] of Object.entries(signatureTypes)) if (matches(bytes)) return type;
    return "";
  }

  window.comfortInspectAttachmentType = inspectAttachmentType;
  window.comfortGetAttachmentUrl = async file => {
    const path=file.storagePath||file.path;
    if(path && activeUid && String(path).startsWith("users/"+activeUid+"/attachments/")){
      const result=await supabaseStorageRequest("signed-url",{path});
      const url=new URL(result.signedUrl||"");
      if(url.protocol!=="https:"||url.origin!==SUPABASE_URL||!decodeURIComponent(url.pathname).startsWith("/storage/v1/object/sign/"+SUPABASE_BUCKET+"/users/"+activeUid+"/"))throw new Error("Endereço de anexo inválido.");
      return url.href;
    }
    if(typeof file.dataUrl==="string" && /^data:(application\/pdf|image\/(png|jpeg|webp|gif));base64,/i.test(file.dataUrl)) return file.dataUrl;
    throw new Error("Anexo indisponível para esta conta.");
  };

  function safeFileName(name) {
    return String(name || "arquivo").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-120) || "arquivo";
  }

  async function uploadFile(file, category, uid) {
    if (!storageReady(uid)) throw new Error("O armazenamento seguro de anexos não está disponível para esta conta.");
    if (!file || !allowedTypes.has(file.type)) throw new Error("Tipo de anexo não permitido.");
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error("Cada anexo pode ter até 10 MB.");
    const attachmentId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
    const path = "users/" + uid + "/attachments/" + safeFileName(category || "estudos") + "/" + attachmentId + "-" + safeFileName(file.name);
    const uploaded = await supabaseStorageRequest("upload", { path: path, file: file });
    return { attachmentId: attachmentId, name: String(file.name || "arquivo"), type: file.type, size: Number(file.size) || 0, storagePath: path, storageUrl: uploaded.signedUrl || "", ownerUid: uid, storageProvider: "supabase" };
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  window.comfortPrepareAttachmentFile = async function (file, category) {
    const detectedType = await inspectAttachmentType(file);
    if (!allowedTypes.has(detectedType)) {
      const isHeic = /\.hei[cf]$/i.test(String(file && file.name || "")) || /image\/hei[cf]/i.test(String(file && file.type || ""));
      throw new Error(isHeic ? "Esta foto está em HEIC. Salve ou exporte como JPG para anexá-la." : "Não reconheci o arquivo. Use um PDF, PNG, JPG, WEBP ou GIF válido.");
    }
    if (file.size > MAX_ATTACHMENT_BYTES) throw new Error("Cada anexo pode ter até 10 MB.");
    const normalizedFile = file.type === detectedType ? file : new File([file], file.name || "arquivo", { type: detectedType });
    const uid = activeUid;
    if (storageReady(uid)) {
      try { return await uploadFile(normalizedFile, category, uid); }
      catch (error) {
        console.error("ComfortStudy: falha ao enviar anexo ao Supabase Storage", error);
        if (file.size > LOCAL_ATTACHMENT_BYTES) throw new Error(error.message || "Não foi possível enviar o anexo ao armazenamento. Confira a configuração do Supabase.");
        const localData = await readFileAsDataUrl(normalizedFile);
        return { name: String(file.name || "arquivo"), type: detectedType, size: Number(file.size) || 0, dataUrl: localData, storagePending: true };
      }
    }
    if (file.size > LOCAL_ATTACHMENT_BYTES) throw new Error("Anexos acima de 700 KB precisam do armazenamento seguro configurado e de conexão com a internet.");
    return { name: String(file.name || "arquivo"), type: detectedType, size: Number(file.size) || 0, dataUrl: await readFileAsDataUrl(normalizedFile), storagePending: Boolean(uid) };
  };

  window.comfortDeleteAttachment = function (file) {
    if (!file || !file.storagePath || !activeUid || !storageReady(activeUid)) return Promise.resolve(false);
    const prefix = "users/" + activeUid + "/attachments/";
    if (!String(file.storagePath).startsWith(prefix)) return Promise.resolve(false);
    return supabaseStorageRequest("delete", { path: file.storagePath }).then(() => true).catch(error => {
      console.warn("ComfortStudy: não foi possível remover a cópia do anexo na nuvem.", error);
      return false;
    });
  };

  async function cloudSafeFile(file, uid, allowUpload = true) {
    if (!file || typeof file !== "object") return file;
    if(file.path && !file.storagePath)file.storagePath=file.path;
    if (allowUpload && !file.storagePath && typeof file.dataUrl === "string" && storageReady(uid)) {
      try {
        const response = await fetch(file.dataUrl);
        const blob = await response.blob();
        const uploaded = await uploadFile(new File([blob], file.name || "arquivo", { type: file.type || blob.type }), "migrados", uid);
        Object.assign(file, uploaded);
        delete file.storagePending;
      } catch (error) {
        console.error("ComfortStudy: não foi possível migrar um anexo antigo", error);
        if (Number(file.size) > LOCAL_ATTACHMENT_BYTES) throw error;
        file.storagePending = true;
      }
    } else if (!file.storagePath && typeof file.dataUrl === "string" && uid && navigator.onLine !== false && !storageReady(uid)) {
      file.storagePending = true;
    }
    const clean = Object.assign({}, file);
    delete clean.dataUrl;
    delete clean.storageUrl;
    delete clean.url;
    return clean;
  }

  async function cloudSafeValue(key, value, uid, allowUpload = true) {
    if (key === "comfortSubjectContents" && value && typeof value === "object" && !Array.isArray(value)) {
      const clean = {};
      for (const subject of Object.keys(value)) {
        const entries = value[subject];
        clean[subject] = Array.isArray(entries) ? await Promise.all(entries.map(async item => Object.assign({}, item, {
          files: await Promise.all((Array.isArray(item.files) ? item.files : []).map(file => cloudSafeFile(file, uid, allowUpload)))
        }))) : entries;
      }
      return clean;
    }
    if (key === "comfortTaskFiles" && value && typeof value === "object" && !Array.isArray(value)) {
      const clean = {};
      for (const taskId of Object.keys(value)) clean[taskId] = await Promise.all((Array.isArray(value[taskId]) ? value[taskId] : []).map(file => cloudSafeFile(file, uid, allowUpload)));
      return clean;
    }
    if (key === "comfortStudyReaderFiles" && Array.isArray(value)) return Promise.all(value.map(file => cloudSafeFile(file, uid, allowUpload)));
    if (key === "comfortOfficialNotes" && Array.isArray(value)) return Promise.all(value.map(async note=>({...note,attachments:await Promise.all((note.attachments||[]).map(file=>cloudSafeFile(file,uid,allowUpload)))})));
    return value;
  }

  async function resolveStorageUrls(key, value, uid) {
    if (!storageReady(uid) || !value) return value;
    const resolveFile = async file => {
      if (!file || !file.storagePath || !String(file.storagePath).startsWith("users/" + uid + "/attachments/")) return file;
      try {
        const result = await supabaseStorageRequest("signed-url", { path: file.storagePath });
        file.storageUrl = result.signedUrl || "";
      } catch (error) { console.warn("ComfortStudy: anexo da nuvem indisponível", error); }
      return file;
    };
    if (key === "comfortSubjectContents" && typeof value === "object" && !Array.isArray(value)) {
      for (const subject of Object.keys(value)) if (Array.isArray(value[subject])) for (const item of value[subject]) if (Array.isArray(item.files)) for (const file of item.files) await resolveFile(file);
    } else if (key === "comfortTaskFiles" && typeof value === "object") {
      for (const taskId of Object.keys(value)) if (Array.isArray(value[taskId])) for (const file of value[taskId]) await resolveFile(file);
    } else if (key === "comfortStudyReaderFiles" && Array.isArray(value)) {
      for (const file of value) await resolveFile(file);
    }
    return value;
  }
  function hasLocalFilesToUpload(key, value) {
    const hasFile = file => Boolean(file && typeof file.dataUrl === "string" && !file.storagePath);
    if (key === "comfortSubjectContents" && value && typeof value === "object") return Object.keys(value).some(subject => (Array.isArray(value[subject]) ? value[subject] : []).some(item => (Array.isArray(item.files) ? item.files : []).some(hasFile)));
    if (key === "comfortTaskFiles" && value && typeof value === "object") return Object.keys(value).some(taskId => (Array.isArray(value[taskId]) ? value[taskId] : []).some(hasFile));
    if (key === "comfortStudyReaderFiles" && Array.isArray(value)) return value.some(hasFile);
    if (key === "comfortOfficialNotes" && Array.isArray(value)) return value.some(n=>(n.attachments||[]).some(hasFile));
    return false;
  }
  const dbReady = () => window.comfortFirebaseConfigured && window.comfortDb && window.comfortAuth;

  // Um único fluxo de escrita por conta. A fila é registrada ANTES do atraso de rede.
  const OWNER_KEY = "comfortDataOwnerUid";
  const BASE_KEY = "comfortSyncBaseV2";
  const KNOWN_KEY="comfortSyncKnownV2";
  let confirmedKeys=new Set();
  const knownBase = new Map();
  const revisions = new Map();
  const inflight = new Map();
  let initialRead = false, syncing = false, hydrationTask = null, failure = null, lastSync = 0, retryTimer = null;
  const own = uid => Boolean(uid && activeUid === uid && originalGet(OWNER_KEY) === uid &&
    window.comfortAuth?.currentUser?.uid === uid);
  const dbReadyFor = uid => dbReady() && own(uid);
  const normalRaw = (key, value) => key === "comfortTheme" && typeof value === "string" ? value : JSON.stringify(value);
  function status() {
    const state = !activeUid ? "waiting" : navigator.onLine === false ? "offline" :
      failure ? "error" : hydrating || syncing || inflight.size ? "syncing" :
      !initialRead ? "waiting" : pendingKeys.size ? "pending" : "synced";
    const detail = { state, pending: pendingKeys.size, lastSync, message: failure ? "A nuvem não confirmou os dados. Suas alterações locais serão reenviadas." : "" };
    window.comfortSyncStatus = detail;
    window.dispatchEvent(new CustomEvent("comfort-sync-status", { detail }));
  }
  function persistPendingKeys() {
    try { originalSet(PENDING_KEY, JSON.stringify([...pendingKeys])); } catch(error) { failure=error; console.warn("ComfortStudy: não há espaço para gravar a fila de sincronização",error); }
    // A base permite conciliar alterações de registros diferentes mesmo após recarregar.
    // Se o espaço local estiver apertado, a fila (prioritária) continua preservada.
    try { originalSet(BASE_KEY, JSON.stringify(Object.fromEntries([...knownBase].filter(([k]) => pendingKeys.has(k))))); }
    catch (_) {}
    status();
  }
  function markPending(key, previous) {
    if (!KEYS.includes(key)) return;
    if (!pendingKeys.has(key) && previous !== undefined) knownBase.set(key, previous);
    pendingKeys.add(key);
    revisions.set(key, (revisions.get(key) || 0) + 1);
    persistPendingKeys();
  }
  function clearTimers() { timers.forEach(clearTimeout); timers.clear(); }
  function schedule(key, delay = 550) {
    if(key==="comfortStudySeconds" && timers.has(key) && delay!==0)return;
    if(key==="comfortStudySeconds" && delay!==0)delay=30000;
    clearTimeout(timers.get(key));
    if (!initialRead || hydrating || navigator.onLine === false) return;
    timers.set(key, setTimeout(() => { timers.delete(key); writeKey(key, activeUid); }, delay));
  }
  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (navigator.onLine !== false && activeUid) retryTimer = setTimeout(() => refreshCloud(), 15000);
  }
  const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const idList = value => Array.isArray(value) && value.every(item => plain(item) && item.id != null);
  function mergeChanges(base, local, remote) {
    if(base===undefined && idList(local)&&idList(remote))base=[];
    if(base===undefined && plain(local)&&plain(remote))base={};
    if (equal(local, base)) return remote;
    if (equal(remote, base) || equal(remote, local)) return local;
    if (idList(base) && idList(local) && idList(remote)) {
      const b = new Map(base.map(x => [String(x.id),x]));
      const l = new Map(local.map(x => [String(x.id),x]));
      const r = new Map(remote.map(x => [String(x.id),x]));
      const output = [];
      for (const id of new Set([...r.keys(),...l.keys()])) {
        const v = mergeChanges(b.get(id),l.get(id),r.get(id));
        if (v !== undefined) output.push(v);
      }
      return output;
    }
    if (plain(base) && plain(local) && plain(remote)) {
      const output = {};
      for (const k of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])) {
        if (["__proto__","constructor","prototype"].includes(k)) continue;
        const value = mergeChanges(base[k],local[k],remote[k]);
        if (value !== undefined) output[k] = value;
      }
      return output;
    }
    return local; // Alterações conflitantes no mesmo campo: prevalece a edição local pendente.
  }
  async function writeKey(key, uid) {
    if (!dbReadyFor(uid) || !initialRead || hydrating || !pendingKeys.has(key) || navigator.onLine === false) return false;
    if (inflight.has(key)) return inflight.get(key);
    const revision = revisions.get(key), raw = originalGet(key), baseRaw = knownBase.get(key);
    const task = (async () => {
      try {
        const local = raw === null ? undefined : safeParse(raw);
        const clean = raw === null ? undefined : await cloudSafeValue(key, local, uid);
        if (!own(uid)) return false;
        if (hasLocalFilesToUpload(key, local)) {
          if(raw!==null&&revisions.get(key)===revision&&originalGet(key)===raw&&JSON.stringify(local)!==raw) originalSet(key,normalRaw(key,local));
          throw new Error("Anexos aguardando envio");
        }
        let result = clean;
        const ref = comfortDb.collection("users").doc(uid).collection("data").doc(key);
        if (typeof comfortDb.runTransaction === "function" && baseRaw !== undefined && raw !== null) {
          const base = baseRaw === null ? undefined : await cloudSafeValue(key, safeParse(baseRaw), uid, false);
          await comfortDb.runTransaction(async transaction => {
            const snap = await transaction.get(ref);
            if (!own(uid)) throw new Error("Sessão alterada");
            const remote = snap.exists ? snap.data().value : undefined;
            result = mergeChanges(base, clean, remote);
            if (result === undefined) transaction.delete(ref);
            else transaction.set(ref,{value:result,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
          });
        } else if (raw === null) await ref.delete();
        else await ref.set({value:clean,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
        if (!own(uid)) return false;
        if (revisions.get(key) === revision && originalGet(key) === raw) {
          if (result === undefined) originalRemove(key);
          else {
            const restored = restoreLocalAttachments(key, result, local);
            originalSet(key, normalRaw(key, restored));
          }
          pendingKeys.delete(key); knownBase.delete(key);
          if (result !== undefined && !equal(result, clean)) signalData();
        } else {
          // Uma edição nova chegou durante o envio: nunca retirar sua pendência.
          knownBase.set(key, result === undefined ? null : normalRaw(key,result));
          schedule(key, 0);
        }
        confirmedKeys.add(key);try{originalSet(KNOWN_KEY,JSON.stringify([...confirmedKeys]));}catch(_){}
        failure = null; lastSync = Date.now(); persistPendingKeys();
        return true;
      } catch (error) {
        if (own(uid)) { failure = error; status(); scheduleRetry(); }
        console.warn("ComfortStudy: sincronização pendente", key, error);
        return false;
      }
    })();
    inflight.set(key, task); status();
    try { return await task; }
    finally { inflight.delete(key); status(); if (own(uid) && pendingKeys.has(key) && revisions.get(key) !== revision) schedule(key, 0); }
  }
  // Mantém referências locais já existentes sem ressuscitar arquivos excluídos na nuvem.
  function restoreLocalAttachments(key, value, local) {
    const match = (remote, list) => {
      const file = (Array.isArray(list) ? list : []).find(f => remote.storagePath && remote.storagePath === f.storagePath ||
        remote.attachmentId && remote.attachmentId === f.attachmentId ||
        !remote.storagePath && !f.storagePath && (remote.id != null && remote.id === f.id || remote.name === f.name));
      return file ? {...remote, ...(file.dataUrl && !remote.storagePath ? {dataUrl:file.dataUrl} : {}), ...(file.storageUrl ? {storageUrl:file.storageUrl} : {})} : remote;
    };
    if (!value || !local) return value;
    if (key === "comfortTaskFiles") for (const id of Object.keys(value)) if (Array.isArray(value[id])) value[id] = value[id].map(f => match(f, local[id]));
    if (key === "comfortStudyReaderFiles" && Array.isArray(value)) return value.map(f => match(f, local));
    if (key === "comfortSubjectContents") for (const subject of Object.keys(value)) if (Array.isArray(value[subject])) for (const note of value[subject]) {
      const prev = (Array.isArray(local[subject]) ? local[subject] : []).find(n => n.id === note.id);
      if (Array.isArray(note.files) && prev) note.files = note.files.map(f => match(f, prev.files));
    }
    if (key === "comfortOfficialNotes" && Array.isArray(value)) for (const note of value) {
      const prev = Array.isArray(local) && local.find(n => n.id === note.id);
      if (Array.isArray(note.attachments) && prev) note.attachments = note.attachments.map(f => match(f,prev.attachments));
    }
    return value;
  }
  let changeTimer = null;
  function signalData() {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => window.dispatchEvent(new CustomEvent("comfort-cloud-data")), 120);
  }
  const trackedSet = function (key, value) {
    key=String(key); value=String(value);
    const before = originalGet(key);
    if (before === value) return;
    if (KEYS.includes(key) && activeUid && !own(activeUid)) throw new Error("A conta mudou. Reabra o ComfortStudy.");
    originalSet(key,value);
    if (KEYS.includes(key) && own(activeUid)) { markPending(key,before); schedule(key); }
  };
  const trackedRemove = function (key) {
    key=String(key); const before=originalGet(key);
    if (before === null) return;
    if (KEYS.includes(key) && activeUid && !own(activeUid)) throw new Error("A conta mudou. Reabra o ComfortStudy.");
    originalRemove(key);
    if (KEYS.includes(key) && own(activeUid)) { markPending(key,before); schedule(key,0); }
  };
  // Storage é um objeto exótico nos navegadores. Interceptar o protótipo evita
  // que a atribuição a localStorage.setItem seja tratada como uma chave de dados.
  if(typeof Storage!=="undefined" && Storage.prototype){
    const setItem=Storage.prototype.setItem,removeItem=Storage.prototype.removeItem;
    Storage.prototype.setItem=function(key,value){return this===localStorage?trackedSet(key,value):setItem.call(this,key,value);};
    Storage.prototype.removeItem=function(key){return this===localStorage?trackedRemove(key):removeItem.call(this,key);};
  }else { localStorage.setItem=trackedSet;localStorage.removeItem=trackedRemove; }
  async function flushOfflineChanges() {
    if (!initialRead || !own(activeUid) || navigator.onLine === false || hydrating) return false;
    const uid=activeUid; clearTimers(); syncing=true; status();
    try {
      // Lotes pequenos: não sobrecarregar conexões e notebooks modestos.
      const keys=[...pendingKeys];
      for(let i=0;i<keys.length;i+=3) await Promise.all(keys.slice(i,i+3).map(k=>writeKey(k,uid)));
      return own(uid) && pendingKeys.size===0;
    } finally { syncing=false; status(); }
  }
  window.comfortCloudFlush = async function () {
    if (!activeUid || !own(activeUid)) return false;
    if (navigator.onLine === false) return pendingKeys.size === 0;
    // Um desligamento ou Firestore indisponível não deixa a interface esperando para sempre.
    const work = async () => { if (!initialRead) await refreshCloud(); return flushOfflineChanges(); };
    return Promise.race([work(),new Promise(resolve=>setTimeout(()=>resolve(false),10000))]);
  };
  window.comfortSyncKeys = KEYS.slice();
  window.comfortClearLocalUserData = function () {
    if (pendingKeys.size || inflight.size) return false;
    clearTimers(); clearTimeout(retryTimer);
    for (const key of [...KEYS,...LOCAL_ONLY_KEYS,OWNER_KEY,BASE_KEY,KNOWN_KEY,PENDING_KEY,"comfortAuthUser","comfortSession","comfortLegacyEmail","comfortLegacyUid","comfortUndoHistory"]) originalRemove(key);
    return true;
  };
  function attachOwner(user) {
    let account = safeParse(originalGet("comfortAuthUser") || "null");
    const marker=originalGet(OWNER_KEY), legacyUid=originalGet("comfortLegacyUid"), legacyEmail=originalGet("comfortLegacyEmail");
    const prior = marker || (legacyUid !== null ? legacyUid : account?.uid);
    const same = prior ? String(prior) === user.uid :
      Boolean(legacyEmail || account?.email) && String(legacyEmail !== null ? legacyEmail : account.email).toLowerCase() === String(user.email || "").toLowerCase();
    if (!same) {
      const pending=safeParse(originalGet(PENDING_KEY)||"[]");
      if (prior && Array.isArray(pending) && pending.length) {
        // Preservar alterações não enviadas da outra conta, sem exibi-las nesta sessão.
        const stash={pending,base:originalGet(BASE_KEY),values:{}};
        for (const key of pending.filter(k=>KEYS.includes(k))) stash.values[key]=originalGet(key);
        originalSet("comfortSyncStash:"+prior,JSON.stringify(stash));
      }
      for(const key of [...KEYS,...LOCAL_ONLY_KEYS,BASE_KEY,KNOWN_KEY,"comfortUndoHistory"]) originalRemove(key);
    }
    originalSet(OWNER_KEY,user.uid);
    originalSet("comfortAuthUser",JSON.stringify({uid:user.uid,name:user.displayName||"Estudante",email:user.email||""}));
    originalRemove("comfortLegacyUid"); originalRemove("comfortLegacyEmail");
    originalSet("comfortSession","1");
    const known=safeParse(originalGet(KNOWN_KEY)||"[]");confirmedKeys=new Set(Array.isArray(known)?known.filter(k=>KEYS.includes(k)):[]);
    const saved = safeParse(originalGet(PENDING_KEY)||"[]");
    pendingKeys=new Set(Array.isArray(saved)?saved.filter(k=>KEYS.includes(k)):[]);
    const storedBase=safeParse(originalGet(BASE_KEY)||"{}");
    knownBase.clear(); if (plain(storedBase)) Object.entries(storedBase).forEach(([k,v])=>{if(pendingKeys.has(k))knownBase.set(k,v);});
    const stashKey="comfortSyncStash:"+user.uid, stash=safeParse(originalGet(stashKey)||"null");
    if(stash && plain(stash.values)){
      const bases=safeParse(stash.base||"{}");
      for(const k of Object.keys(stash.values).filter(k=>KEYS.includes(k))){
        const value=stash.values[k]; if(value===null) originalRemove(k); else originalSet(k,value);
        pendingKeys.add(k); if(plain(bases)&&k in bases) knownBase.set(k,bases[k]);
      }
      persistPendingKeys(); originalRemove(stashKey);
    } else persistPendingKeys();
  }
  async function refreshCloud() {
    const uid=activeUid;
    if (!dbReadyFor(uid) || navigator.onLine === false) { status(); return false; }
    if (hydrationTask) return hydrationTask;
    const initial=!initialRead; hydrating=true; status();
    hydrationTask=(async()=>{
      try {
        const root=comfortDb.collection("users").doc(uid);
        const collection=await Promise.race([root.collection("data").get({source:"server"}),new Promise((_,reject)=>setTimeout(()=>reject(new Error("Tempo limite de leitura da nuvem")),9000))]);
        if (!own(uid)) return false;
        const remote=new Map(collection.docs.filter(doc=>doc.data().value!==undefined).map(doc=>[doc.id,doc.data().value]));
        if(!remote.has("comfortProfile") && remote.has("profile")) remote.set("comfortProfile",remote.get("profile"));
        let changed=false;
        for(const key of KEYS) {
          const raw=originalGet(key);
          if(pendingKeys.has(key)||inflight.has(key)) continue;
          if(remote.has(key)){
            confirmedKeys.add(key);
            const value=restoreLocalAttachments(key,remote.get(key),safeParse(raw||"null"));
            const encoded=normalRaw(key,value);
            if(encoded!==raw){originalSet(key,encoded);changed=true;}
          } else if(initial && raw!==null && !confirmedKeys.has(key)) markPending(key,null);
          else if(raw!==null){originalRemove(key);changed=true;}
        }
        if(!originalGet("comfortProfile")&&!pendingKeys.has("comfortProfile")){
          const account=safeParse(originalGet("comfortAuthUser"));
          originalSet("comfortProfile",JSON.stringify({name:account.name,email:account.email,school:"",course:"",bio:""}));
          markPending("comfortProfile",null);changed=true;
        }
        for (const key of ["comfortSubjectContents","comfortTaskFiles","comfortStudyReaderFiles","comfortOfficialNotes"]) {
          const raw=originalGet(key), value=safeParse(raw||"null");
          if(hasLocalFilesToUpload(key,value) && !pendingKeys.has(key)) markPending(key,raw);
          // URLs assinadas são carregadas sem bloquear a abertura do painel.
          if(raw && !pendingKeys.has(key)) resolveStorageUrls(key,value,uid).then(resolved=>{
            if(own(uid)&&originalGet(key)===raw&&!pendingKeys.has(key)){
              const next=normalRaw(key,resolved);
              if(next!==raw){originalSet(key,next);signalData();}
            }
          }).catch(()=>{});
        }
        try{originalSet(KNOWN_KEY,JSON.stringify([...confirmedKeys]));}catch(_){}
        initialRead=true; failure=null; lastSync=Date.now(); delete window.comfortCloudError;
        if(changed) signalData();
        return true;
      } catch(error) {
        if(own(uid)){failure=error; window.comfortCloudError=error; scheduleRetry();}
        return false;
      } finally {
        hydrating=false; hydrationTask=null; status();
        resolveReady(initialRead);
        window.dispatchEvent(new CustomEvent("comfort-cloud-ready",{detail:{success:initialRead,uid}}));
        if(initialRead && pendingKeys.size && !failure) setTimeout(flushOfflineChanges,0);
      }
    })();
    return hydrationTask;
  }
  window.comfortSyncNow = async () => { const loaded=await refreshCloud(); return loaded && await flushOfflineChanges(); };
  window.addEventListener("online",()=>refreshCloud());
  window.addEventListener("offline",status);
  window.addEventListener("focus",()=>{if(Date.now()-lastSync>45000)refreshCloud();});
  window.addEventListener("storage",event=>{
    if(event.key===OWNER_KEY && event.newValue!==activeUid && activeUid) location.replace("index.html");
  });
  if(!dbReady()){window.comfortCloudReady=Promise.resolve(false);return;}
  comfortAuth.onAuthStateChanged(user=>{
    if(!user){clearTimers();clearTimeout(retryTimer);activeUid=null;resolveReady(false);status();return;}
    if(activeUid===user.uid)return;
    if(activeUid && activeUid!==user.uid){location.reload();return;}
    try {
      activeUid=user.uid; attachOwner(user); status();
      if(navigator.onLine===false){resolveReady(false);return;}
      refreshCloud();
    } catch(error) {
      // Não abrir dados da conta anterior caso não haja espaço para preservar a fila.
      console.error("ComfortStudy: armazenamento local indisponível",error);
      activeUid=null;window.comfortCloudError=error;resolveReady(false);
      document.addEventListener("DOMContentLoaded",()=>{document.body.textContent="Não foi possível preparar o armazenamento desta conta. Libere espaço ou volte à conta anterior para sincronizar seus dados.";},{once:true});
      if(document.readyState!=="loading") document.body.textContent="Não foi possível preparar o armazenamento desta conta. Libere espaço ou volte à conta anterior para sincronizar seus dados.";
    }
  });
})();
