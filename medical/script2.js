/* script2.js
   صفحة تسجيل الدخول وإدخال الأعراض وعرض التقييم والانتقال للحجز.
*/

const API_BASE_URL =
    const API_BASE_URL = 'https://medical-triage-backend-v0sy.onrender.com';
const ANALYZE_URL = `${API_BASE_URL}/api/analyze`;
const BOOKING_PAGE_URL = 'booking.html';

const ASSESSMENT_TIMEOUT_MS = 70000;

const ROLE_LABELS = {
    patient: 'مريض',
    doctor: 'طبيب',
    admin: 'مدير النظام'
};

const TRIAGE_LEVELS = {
    EMERGENCY: {
        title: 'تحذير طارئ',
        className: 'triage-emergency'
    },
    NEEDSINFO: {
        title: 'لا تكفي المعلومات لتحديد الاستعجال',
        className: 'triage-info'
    },
    URGENT: {
        title: 'عاجل وفق القواعد التجريبية',
        className: 'triage-urgent'
    },
    CLINICAL_REVIEW: {
        title: 'يتطلب مراجعة مختص',
        className: 'triage-review'
    },
    ROUTINE: {
        title: 'لم تتحقق القواعد المدرجة؛ لا يثبت السلامة',
        className: 'triage-routine'
    }
};

let selectedRole = 'patient';

let loginBusy = false;
let sessionCheckBusy = false;
let assessmentBusy = false;

let assessmentController = null;
let assessmentRequestNumber = 0;

let recognition = null;
let voiceBusy = false;
let voiceSessionNumber = 0;
let voiceTextBeforeRecording = '';


// --------------------------------------------------
// أدوات مساعدة
// --------------------------------------------------

function getElement(id) {
    return document.getElementById(id);
}


function setText(id, text) {
    const element = getElement(id);

    if (element) {
        element.textContent = text;
    }
}


function setStatus(id, message, isError = false) {
    const element = getElement(id);

    if (!element) return;

    element.textContent = message;
    element.classList.toggle('text-danger', isError);
}


function getStoredToken() {
    const candidates = [
        localStorage.getItem('userToken'),
        localStorage.getItem('token')
    ];

    return candidates.find(token =>
        typeof token === 'string' &&
        token.trim() !== '' &&
        token !== 'undefined' &&
        token !== 'null'
    ) || null;
}


function clearStoredSession() {
    [
        'userToken',
        'token',
        'userRole',
        'userName',
        'userClinic',
        'userId'
    ].forEach(key => {
        localStorage.removeItem(key);
    });
}


function makeError(message, status = null) {
    const error = new Error(message);
    error.status = status;
    return error;
}


async function readJsonResponse(response, options = {}) {
    const raw = await response.text();
    const isLoginRequest = Boolean(options.isLogin);

    let data;

    try {
        data = JSON.parse(raw);

    } catch {
        if (response.status === 401) {
            throw makeError(
                isLoginRequest
                    ? 'اسم المستخدم أو كلمة المرور خطأ يرجى اعادة المحاولة'
                    : 'انتهت جلسة الدخول أو تعذر التحقق منها. يرجى تسجيل الدخول مجددًا.',
                401
            );
        }

        throw makeError(
            `الخادم أعاد استجابة غير JSON. HTTP ${response.status}. ` +
            'راجعي استجابة الطلب في Network.',
            response.status
        );
    }

    if (!response.ok) {
        if (response.status === 401) {
            throw makeError(
                isLoginRequest
                    ? 'اسم المستخدم أو كلمة المرور خطأ يرجى اعادة المحاولة'
                    : 'انتهت جلسة الدخول أو تعذر التحقق منها. يرجى تسجيل الدخول مجددًا.',
                401
            );
        }

        const detail =
            data?.error ||
            data?.message ||
            data?.detail ||
            `فشل الطلب: HTTP ${response.status}`;

        throw makeError(
            typeof detail === 'string'
                ? detail
                : JSON.stringify(detail),
            response.status
        );
    }

    return data;
}


function redirectToRole(role) {
    const destinations = {
        patient: 'index2.html?view=patient_dashboard',
        doctor: 'doctor_dashboard.html',
        admin: 'admin_dashboard.html'
    };

    if (destinations[role]) {
        window.location.href = destinations[role];
    }
}


// --------------------------------------------------
// معرفات الانتقال للحجز
// --------------------------------------------------

function clearPendingBookingContext() {
    try {
        sessionStorage.removeItem('pendingBookingContext');
    } catch {
        // لا نوقف الصفحة إذا كان المتصفح يمنع التخزين.
    }
}


function getPendingBookingContext() {
    try {
        const raw = sessionStorage.getItem('pendingBookingContext');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}


function savePendingBookingContext(data, extra = {}) {
    const symptomId = Number(data.symptom_id);
    const specialtyId = Number(data.specialty?.specialty_id);

    if (
        data.symptoms_saved !== true ||
        data.prediction_saved !== true ||
        !Number.isSafeInteger(symptomId) ||
        symptomId <= 0 ||
        !Number.isSafeInteger(specialtyId) ||
        specialtyId <= 0
    ) {
        throw new Error(
            'وصلت النتيجة، لكن بيانات التقييم المحفوظ غير مكتملة للحجز.'
        );
    }

    const userId = localStorage.getItem('userId');

    const context = {
        symptom_id: symptomId,
        specialty_id: specialtyId,
        clinic: extra.clinic || data.clinic_suggestion || data.specialty?.name_ar || data.specialty?.name || '',
        triage_level: extra.triage_level || data.triage?.triage_level || '',
        user_id: userId || null,
        created_at: new Date().toISOString()
    };

    sessionStorage.setItem(
        'pendingBookingContext',
        JSON.stringify(context)
    );

    return context;
}


function goToBookingPage() {
    const button = getElement('goToBookingButton');
    if (!button || button.disabled) return;

    const context = getPendingBookingContext();
    if (!context || !context.symptom_id || !context.specialty_id) {
        setStatus(
            'assessmentSaveStatus',
            'يرجى إجراء تحليل الأعراض أولًا قبل الانتقال إلى صفحة الحجز.',
            true
        );
        return;
    }

    const params = new URLSearchParams({
        symptom_id: String(context.symptom_id),
        specialty_id: String(context.specialty_id),
        clinic: String(context.clinic || ''),
        triage_level: String(context.triage_level || ''),
        same_day: context.triage_level === 'URGENT' ? '1' : '0',
        patient_id: String(context.user_id || localStorage.getItem('userId') || '')
    });

    window.location.href = `${BOOKING_PAGE_URL}?${params.toString()}`;
}


// --------------------------------------------------
// عرض صفحة الدخول أو صفحة المريض
// --------------------------------------------------

function showLoginView(message = '') {
    getElement('authSection')?.classList.remove('d-none');
    getElement('patientSection')?.classList.add('d-none');
    getElement('logoutBtnContainer')?.classList.add('d-none');

    setStatus(
        'loginStatus',
        message,
        Boolean(message)
    );
}


function showPatientView() {
    getElement('authSection')?.classList.add('d-none');
    getElement('patientSection')?.classList.remove('d-none');
    getElement('logoutBtnContainer')?.classList.remove('d-none');

    setText(
        'patientName',
        localStorage.getItem('userName') || 'بك'
    );

    setStatus('loginStatus', '');
}


// --------------------------------------------------
// اختيار نوع الحساب
// --------------------------------------------------

function selectRole(role) {
    if (!['patient', 'doctor', 'admin'].includes(role)) {
        return;
    }

    selectedRole = role;

    document.querySelectorAll('.role-tab-btn').forEach(button => {
        const active = button.id === `btn-role-${role}`;

        button.classList.toggle('btn-primary', active);
        button.classList.toggle('btn-outline-primary', !active);
        button.classList.toggle('active', active);

        button.setAttribute(
            'aria-pressed',
            String(active)
        );
    });
}


// --------------------------------------------------
// تسجيل الدخول
// --------------------------------------------------

async function handleLogin(event) {
    event?.preventDefault();

    if (loginBusy) return;

    const emailInput = getElement('loginEmail');
    const passwordInput = getElement('loginPassword');

    const email = emailInput?.value.trim() || '';
    const password = passwordInput?.value || '';

    if (!email || !password) {
        setStatus(
            'loginStatus',
            'يرجى إدخال اسم المستخدم أو البريد وكلمة المرور.',
            true
        );

        return;
    }

    loginBusy = true;

    if (getElement('loginButton')) {
        getElement('loginButton').disabled = true;
    }

    document.querySelectorAll('.role-tab-btn').forEach(button => {
        button.disabled = true;
    });

    setStatus('loginStatus', 'جارٍ تسجيل الدخول...');

    try {
        const response = await fetch(
            `${API_BASE_URL}/api/login`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify({
                    email,
                    password,
                    role: selectedRole
                })
            }
        );

        const data = await readJsonResponse(response, { isLogin: true });

        const token = data.access_token || data.token;

        if (typeof token !== 'string' || !token.trim()) {
            throw new Error(
                'الخادم لم يُرجع رمز دخول صالحًا.'
            );
        }

        const actualRole =
            data.role ||
            data.user?.role;

        if (!['patient', 'doctor', 'admin'].includes(actualRole)) {
            throw new Error(
                'الخادم أعاد نوع حساب غير معروف.'
            );
        }

        if (actualRole !== selectedRole) {
            throw new Error(
                `هذا الحساب مسجل كـ (${ROLE_LABELS[actualRole]}) ولا يطابق اختيار (${ROLE_LABELS[selectedRole]}). يرجى اختيار نوع الحساب الصحيح.`
            );
        }

        const userRole = actualRole;

        let name = data.name || data.user?.name || '';

        if (typeof name !== 'string' || !name.trim()) {
            name = email.split('@')[0] || 'المستخدم';
        }

        const userId =
            data.user_id ??
            data.user?.id ??
            data.user?.user_id;

        const clinic =
            data.clinic ||
            data.user?.clinic ||
            data.specialty ||
            data.user?.specialty ||
            '';

        clearStoredSession();

        localStorage.setItem('userToken', token);
        localStorage.setItem('token', token);
        localStorage.setItem('userRole', userRole);
        localStorage.setItem('userName', name);
        localStorage.setItem('userClinic', String(clinic));

        if (userId !== undefined && userId !== null) {
            localStorage.setItem('userId', String(userId));
        }

        if (passwordInput) {
            passwordInput.value = '';
        }

        redirectToRole(userRole);

    } catch (error) {
        setStatus(
            'loginStatus',
            error instanceof TypeError
             ? 'تعذر الاتصال بخادم تسجيل الدخول. تأكد من تشغيل الخادم أو توفر الاتصال.'
                : error.message,
            true
        );

    } finally {
        loginBusy = false;

        if (getElement('loginButton')) {
            getElement('loginButton').disabled = false;
        }

        document.querySelectorAll('.role-tab-btn').forEach(button => {
            button.disabled = false;
        });
    }
}


// --------------------------------------------------
// التحقق من الجلسة
// --------------------------------------------------

async function verifyPatientSession() {
    const token = getStoredToken();

    if (!token) {
        showLoginView('يرجى تسجيل الدخول بحساب المريض.');
        return;
    }

    sessionCheckBusy = true;

    showLoginView();
    setStatus('loginStatus', 'جارٍ التحقق من الجلسة...');

    try {
        const response = await fetch(
            `${API_BASE_URL}/api/me`,
            {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json'
                }
            }
        );

        const data = await readJsonResponse(response);

        const user = data.user || data;

        const role =
            user.role ||
            data.role ||
            localStorage.getItem('userRole');

        if (role !== 'patient') {
            showLoginView(
                'هذه الصفحة مخصصة لحساب المريض. سجّل الدخول بالحساب المناسب.'
            );

            return;
        }

        localStorage.setItem('userRole', 'patient');

        if (typeof user.name === 'string' && user.name.trim()) {
            localStorage.setItem('userName', user.name);
        }

        showPatientView();

    } catch (error) {
        if (error.status === 401) {
            clearStoredSession();
        }

        showLoginView(
            error instanceof TypeError
             ? 'تعذر الاتصال بخادم الحسابات. تأكد من تشغيل الخادم.'
                : error.message
        );

    } finally {
        sessionCheckBusy = false;
    }
}


function logoutPatient() {
    assessmentRequestNumber++;
    assessmentController?.abort();

    stopVoiceRecognition();
    clearAssessmentDisplay();
    clearStoredSession();

    window.location.href = 'index2.html';
}


// --------------------------------------------------
// عرض تحذير الفرز (EMERGENCY / URGENT)
// --------------------------------------------------

function hideTriageAlert() {
    const alertBox = getElement('triageAlertBox');
    if (!alertBox) return;

    alertBox.classList.remove('is-emergency', 'is-urgent');
    alertBox.style.display = 'none';
    setText('triageAlertTitle', '');
    setText('triageAlertMessage', '');
}


function renderTriageAlert(data) {
    const alertBox = getElement('triageAlertBox');
    if (!alertBox) return;

    const level = String(
        data?.triage_level || data?.triage?.triage_level || ''
    )
        .trim()
        .toUpperCase();

    const isUrgent =
        Boolean(data?.urgent) ||
        level === 'EMERGENCY' ||
        level === 'URGENT';

    if (!isUrgent) {
        hideTriageAlert();
        return;
    }

    const customMsg =
        data?.urgent_message ||
        data?.triage?.message ||
        '';

    alertBox.classList.remove('is-emergency', 'is-urgent');

    if (level === 'EMERGENCY') {
        alertBox.classList.add('is-emergency');
        setText('triageAlertTitle', 'تحذير طارئ (EMERGENCY)');
        setText(
            'triageAlertMessage',
            customMsg ||
            'تم رصد مؤشرات خطر محتملة؛ يرجى التوجه إلى قسم الطوارئ أو الاتصال بالإسعاف فورًا ولا تنتظري الحجز.'
        );
    } else {
        alertBox.classList.add('is-urgent');
        setText('triageAlertTitle', 'تنبيه استعجال (URGENT) — حجز في نفس اليوم');
        setText(
            'triageAlertMessage',
            customMsg ||
            'الحالة تستدعي تقييمًا طبيًا عاجلاً؛ يلزم اختيار موعد متاح في نفس اليوم.'
        );
    }

    alertBox.style.display = 'block';
}


// --------------------------------------------------
// إدارة نتيجة التقييم
// --------------------------------------------------

function disableBookingTransition(message = '') {
    const button = getElement('goToBookingButton');

    if (button) {
        button.disabled = true;
    }

    setStatus('assessmentSaveStatus', message);
}


function enableBookingTransition(message = '') {
    const button = getElement('goToBookingButton');

    if (button) {
        button.disabled = false;
    }

    setStatus('assessmentSaveStatus', message);
}


function clearAssessmentDisplay() {
    clearPendingBookingContext();
    hideTriageAlert();

    getElement('assessmentResult')?.classList.add('d-none');

    setText('triageLevelBadge', '');
    setText('triageMessage', '');
    setText('detectedSpecialty', '');

    getElement('triageReasons')?.replaceChildren();
    getElement('triageReasonsSection')?.classList.add('d-none');

    disableBookingTransition('');
}


function invalidateAssessment() {
    assessmentRequestNumber++;
    assessmentController?.abort();

    clearAssessmentDisplay();
    setStatus('assessmentStatus', '');
}


function setAssessmentBusy(busy) {
    assessmentBusy = busy;

    getElement('assessmentForm')?.setAttribute(
        'aria-busy',
        String(busy)
    );

    [
        'symptomsInput',
        'analyzeButton',
        'resetAssessmentButton',
        'micBtn'
    ].forEach(id => {
        const element = getElement(id);

        if (element) {
            element.disabled = busy;
        }
    });

    setText(
        'analyzeButton',
        busy
            ? 'جارٍ تحليل الأعراض...'
            : 'تحليل الأعراض واقتراح العيادة'
    );

    if (busy) {
        const button = getElement('goToBookingButton');

        if (button) {
            button.disabled = true;
        }
    }
}


// --------------------------------------------------
// إرسال وصف الأعراض
// --------------------------------------------------

async function analyzeSymptoms(event) {
    event?.preventDefault();

    if (assessmentBusy || sessionCheckBusy) return;

    const token = getStoredToken();

    if (!token) {
        showLoginView('يرجى تسجيل الدخول أولًا.');
        return;
    }

    const input = getElement('symptomsInput');
    const question = input?.value.trim() || '';

    if (question.length < 3) {
        setStatus(
            'assessmentStatus',
            'يرجى كتابة وصف الأعراض بثلاثة أحرف على الأقل.',
            true
        );

        input?.focus();
        return;
    }

    if (question.length > 2000) {
        setStatus(
            'assessmentStatus',
            'الحد الأقصى لوصف الأعراض هو 2000 حرف.',
            true
        );

        input?.focus();
        return;
    }

    stopVoiceRecognition();
    clearAssessmentDisplay();

    const requestNumber = ++assessmentRequestNumber;

    const controller = new AbortController();
    assessmentController = controller;

    let timedOut = false;

    const timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, ASSESSMENT_TIMEOUT_MS);

    setAssessmentBusy(true);

    setStatus(
        'assessmentStatus',
        'جارٍ تحليل الأعراض وحفظ النتيجة...'
    );

    try {
        const response = await fetch(
            ANALYZE_URL,
            {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify({
                    symptoms: question
                }),
                signal: controller.signal
            }
        );

        const data = await readJsonResponse(response);

        if (requestNumber !== assessmentRequestNumber) {
            return;
        }

        if (
            !data ||
            typeof data !== 'object' ||
            !data.triage ||
            typeof data.triage.triage_level !== 'string'
        ) {
            throw new Error(
                'استجابة /api/analyze لا تحتوي نتيجة الفرز المتوقعة. ' +
                'تأكدي من استخدام نسخة symptoms.py المعدلة.'
            );
        }

        const displayData = {
            ...data,
            model: data.model_version || 'MARBERTv2',
            clinic_suggestion:
                data.clinic_suggestion ||
                data.specialty?.name_ar ||
                data.specialty?.name ||
                null
        };

        renderTriageAlert(displayData);
        showAssessmentResult(displayData);

        const level = data.triage.triage_level;

        if (level === 'EMERGENCY') {
            disableBookingTransition(
                'لا يُتاح الانتقال للحجز العادي لهذه النتيجة.'
            );

            setStatus(
                'assessmentStatus',
                'وصل تحذير التقييم. لم يتم إنشاء حجز.'
            );

            return;
        }

        if (!Object.prototype.hasOwnProperty.call(
            TRIAGE_LEVELS,
            level
        )) {
            disableBookingTransition(
                'تعذر التحقق من نتيجة الفرز.'
            );

            setStatus(
                'assessmentStatus',
                'وصلت نتيجة غير معروفة؛ لا يمكن تجهيز الحجز.',
                true
            );

            return;
        }

        let context;

        try {
            context = savePendingBookingContext(data, {
                clinic: displayData.clinic_suggestion,
                triage_level: level
            });

        } catch {
            clearPendingBookingContext();

            disableBookingTransition(
                'تعذر تجهيز معرفات الانتقال للحجز. ' +
                'قد تكون البيانات غير مكتملة أو أن المتصفح منع التخزين.'
            );

            setStatus(
                'assessmentStatus',
                'وصلت النتيجة، لكن لم يُجهّز الانتقال للحجز. ' +
                'لم يتم إنشاء موعد.',
                true
            );

            return;
        }

        if (level === 'URGENT') {
            enableBookingTransition(
                `حالة عاجلة (رقم السجل: ${context.symptom_id}). ` +
                'اضغطي «الانتقال إلى الحجز» لاختيار موعد في نفس اليوم.'
            );
        } else {
            enableBookingTransition(
                `تم حفظ التقييم والتخصص (رقم السجل: ${context.symptom_id}). ` +
                'اضغطي «الانتقال إلى الحجز» لاختيار الطبيب والموعد.'
            );
        }

        setStatus(
            'assessmentStatus',
            'اكتمل التحليل وحُفظ سجل الأعراض والتوقع. لم يتم إنشاء حجز.'
        );

        setText(
            'bookingTransitionHelp',
            'الانتقال يفتح صفحة اختيار الطبيب والموعد، ولا ينشئ حجزًا تلقائيًا.'
        );

    } catch (error) {
        if (requestNumber !== assessmentRequestNumber) {
            return;
        }

        clearPendingBookingContext();
        hideTriageAlert();

        if (error.status === 401) {
            clearStoredSession();

            showLoginView(
                'انتهت جلسة الدخول. يرجى تسجيل الدخول مجددًا.'
            );

            return;
        }

        const message = timedOut
            ? 'انتهت مهلة انتظار التحليل. قد يكون الطلب وصل للخادم؛ لم يتم إنشاء موعد من هذه الصفحة.'
            : error.name === 'AbortError'
                ? 'تم إيقاف انتظار نتيجة التحليل.'
                : error instanceof TypeError
                   ? 'تعذر الاتصال بالخادم، أو منع المتصفح قراءة الاستجابة.'
                    : error.message;

        setStatus(
            'assessmentStatus',
            message,
            true
        );

    } finally {
        clearTimeout(timeoutId);

        if (assessmentController === controller) {
            assessmentController = null;
        }

        setAssessmentBusy(false);
    }
}


// --------------------------------------------------
// عرض نتيجة التقييم دون إظهار أسئلة
// --------------------------------------------------

function showAssessmentResult(data) {
    const triage = data.triage;
    const level = triage.triage_level;

    const knownLevel = Object.prototype.hasOwnProperty.call(
        TRIAGE_LEVELS,
        level
    );

    const info = knownLevel
        ? TRIAGE_LEVELS[level]
        : {
            title: 'نتيجة غير معروفة؛ يلزم مراجعة الاستجابة',
            className: 'triage-info'
        };

    const badge = getElement('triageLevelBadge');

    if (badge) {
        badge.className = `triage-badge ${info.className}`;
        badge.textContent = info.title;
    }

    if (level === 'NEEDSINFO') {
        setText(
            'triageMessage',
            'لا تتوفر معلومات منظمة كافية لتحديد درجة الاستعجال. ' +
            'اقتراح العيادة يعتمد على وصف الأعراض، ' +
            'ولا يُعد فرزًا طبيًا مكتملًا أو تأكيدًا لسلامة الحالة.'
        );

    } else {
        setText(
            'triageMessage',
            triage.message ||
            'لم يُرجع الخادم توضيحًا لنتيجة الفرز.'
        );
    }

    const reasons = Array.isArray(triage.reasons)
        ? triage.reasons
        : [];

    const reasonsList = getElement('triageReasons');

    if (reasonsList) {
        reasonsList.replaceChildren();

        reasons.forEach(reason => {
            const item = document.createElement('li');
            item.textContent = String(reason);
            reasonsList.appendChild(item);
        });
    }

    getElement('triageReasonsSection')?.classList.toggle(
        'd-none',
        reasons.length === 0
    );

    setText(
        'resultModel',
        data.model || 'MARBERTv2'
    );

    const clinic =
        typeof data.clinic_suggestion === 'string'
            ? data.clinic_suggestion.trim()
            : '';

    if (level === 'EMERGENCY') {
        setText(
            'detectedSpecialty',
            'لا يُعرض اقتراح حجز عادي في المسار الطارئ.'
        );

        disableBookingTransition(
            'الانتقال للحجز العادي غير متاح لهذه النتيجة.'
        );

    } else if (!knownLevel) {
        setText(
            'detectedSpecialty',
            'يلزم التحقق من نتيجة الخدمة قبل متابعة الحجز.'
        );

        disableBookingTransition(
            'تعذر التحقق من مستوى الفرز الذي أعاده الخادم.'
        );

    } else if (!clinic) {
        setText(
            'detectedSpecialty',
            'لم تُرجع الخدمة اقتراح عيادة.'
        );

        disableBookingTransition(
            'لا توجد عيادة مقترحة يمكن ربطها بالحجز حاليًا.'
        );

    } else {
        setText('detectedSpecialty', clinic);
    }

    getElement('assessmentResult')?.classList.remove('d-none');
    getElement('assessmentResult')?.focus();
}


function resetAssessment() {
    if (assessmentBusy) return;

    stopVoiceRecognition();
    invalidateAssessment();

    getElement('assessmentForm')?.reset();

    setStatus('voiceStatus', '');
    setStatus('assessmentStatus', '');

    getElement('symptomsInput')?.focus();
}


// --------------------------------------------------
// الإدخال الصوتي
// --------------------------------------------------

function updateVoiceUI(recording) {
    voiceBusy = recording;

    const button = getElement('micBtn');

    if (button) {
        button.classList.toggle('btn-danger', !recording);
        button.classList.toggle('btn-warning', recording);

        button.setAttribute(
            'aria-pressed',
            String(recording)
        );
    }

    setText(
        'micText',
        recording
            ? 'جارٍ الاستماع... اضغط للإيقاف'
            : 'اضغط للتحدث'
    );
}


function stopVoiceRecognition() {
    voiceSessionNumber++;

    if (recognition) {
        try {
            recognition.abort();
        } catch {
            // قد تكون جلسة التسجيل انتهت بالفعل.
        }
    }

    recognition = null;
    updateVoiceUI(false);
}


function toggleVoiceRecognition() {
    if (assessmentBusy || sessionCheckBusy) return;

    if (voiceBusy) {
        try {
            recognition?.stop();
        } catch {
            stopVoiceRecognition();
        }

        return;
    }

    const SpeechRecognition =
        window.SpeechRecognition ||
        window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
        setStatus(
            'voiceStatus',
            'الإدخال الصوتي غير مدعوم في هذا المتصفح. يمكنك كتابة الأعراض.',
            true
        );

        return;
    }

    const input = getElement('symptomsInput');

    if (!input) return;

    const currentSession = ++voiceSessionNumber;
    const currentRecognition = new SpeechRecognition();

    recognition = currentRecognition;
    voiceTextBeforeRecording = input.value.trim();

    currentRecognition.lang = 'ar-SA';
    currentRecognition.interimResults = false;
    currentRecognition.continuous = false;
    currentRecognition.maxAlternatives = 1;

    currentRecognition.onstart = () => {
        if (currentSession !== voiceSessionNumber) return;

        updateVoiceUI(true);

        setStatus(
            'voiceStatus',
            'جارٍ الاستماع...'
        );
    };

    currentRecognition.onresult = event => {
        if (
            currentSession !== voiceSessionNumber ||
            assessmentBusy
        ) {
            return;
        }

        const transcript =
            event.results[0][0].transcript.trim();

        input.value = [
            voiceTextBeforeRecording,
            transcript
        ].filter(Boolean).join(' ').slice(0, 2000);

        invalidateAssessment();

        setStatus(
            'voiceStatus',
            'أُضيف النص الصوتي. راجعه وصححه قبل التحليل.'
        );
    };

    currentRecognition.onerror = event => {
        if (currentSession !== voiceSessionNumber) return;

        if (event.error !== 'aborted') {
            setStatus(
                'voiceStatus',
                event.error === 'not-allowed'
                    ? 'لم يُسمح باستخدام الميكروفون. يمكنك كتابة الأعراض.'
                    : 'تعذر التقاط الصوت. حاول مجددًا أو اكتب الأعراض.',
                true
            );
        }

        updateVoiceUI(false);
    };

    currentRecognition.onend = () => {
        if (currentSession !== voiceSessionNumber) return;

        recognition = null;
        updateVoiceUI(false);
    };

    try {
        currentRecognition.start();

    } catch {
        recognition = null;
        updateVoiceUI(false);

        setStatus(
            'voiceStatus',
            'تعذر بدء الإدخال الصوتي.',
            true
        );
    }
}


function startVoiceInput() {
    toggleVoiceRecognition();
}


// --------------------------------------------------
// ربط الأحداث وبدء الصفحة
// --------------------------------------------------

function bindPageEvents() {
    const loginForm = getElement('loginForm');

    if (loginForm) {
        loginForm.addEventListener(
            'submit',
            handleLogin
        );
    }

    const loginButton = getElement('loginButton');

    if (loginButton) {
        loginButton.addEventListener(
            'click',
            handleLogin
        );
    }

    const assessmentForm = getElement('assessmentForm');

    if (assessmentForm) {
        assessmentForm.addEventListener(
            'submit',
            analyzeSymptoms
        );
    }

    const analyzeButton = getElement('analyzeButton');

    if (analyzeButton) {
        analyzeButton.addEventListener(
            'click',
            analyzeSymptoms
        );
    }

    const resetButton = getElement('resetAssessmentButton');

    if (resetButton) {
        resetButton.addEventListener(
            'click',
            resetAssessment
        );
    }

    const micButton = getElement('micBtn');

    if (micButton) {
        micButton.addEventListener(
            'click',
            startVoiceInput
        );
    }

    const bookingButton = getElement('goToBookingButton');

    if (bookingButton) {
        bookingButton.addEventListener(
            'click',
            goToBookingPage
        );
    }

    const logoutButton = getElement('logoutBtn');

    if (logoutButton) {
        logoutButton.addEventListener(
            'click',
            logoutPatient
        );
    }

    document.querySelectorAll('.role-tab-btn').forEach(button => {
        button.addEventListener('click', () => {
            const role =
                button.dataset.role ||
                button.id.replace('btn-role-', '');

            selectRole(role);
        });
    });
}


async function initializePage() {
    const storedRole = localStorage.getItem('userRole');

    selectRole(
        ['patient', 'doctor', 'admin'].includes(storedRole)
            ? storedRole
            : 'patient'
    );

    bindPageEvents();

    clearAssessmentDisplay();
    updateVoiceUI(false);

    getElement('symptomsInput')?.addEventListener(
        'input',
        invalidateAssessment
    );

    const params = new URLSearchParams(
        window.location.search
    );

    if (params.get('view') === 'patient_dashboard') {
        await verifyPatientSession();
    } else {
        showLoginView();
    }
}


document.addEventListener(
    'DOMContentLoaded',
    initializePage
);