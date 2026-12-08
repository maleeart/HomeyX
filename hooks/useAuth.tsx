"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { HomeyUser } from "@/types";
import { auth, googleProvider, isFirebaseConfigured } from "@/lib/firebase";
import {
  signInWithPopup,
  signInWithRedirect,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from "firebase/auth";
import { toast } from "sonner";

interface AuthContextType {
  user: HomeyUser | null;
  firebaseUser: FirebaseUser | null;
  loading: boolean;
  initialized: boolean;
  isGuest: boolean;
  isConfigured: boolean;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string, displayName?: string) => Promise<void>;
  loginAsGuest: (name?: string) => Promise<void>;
  logout: () => Promise<void>;
  updateHouseholdName: (name: string) => void;
}

const GUEST_STORAGE_KEY = "homeyx_guest_user";

const AuthContext = createContext<AuthContextType>({
  user: null,
  firebaseUser: null,
  loading: true,
  initialized: false,
  isGuest: false,
  isConfigured: false,
  loginWithGoogle: async () => {},
  loginWithEmail: async () => {},
  registerWithEmail: async () => {},
  loginAsGuest: async () => {},
  logout: async () => {},
  updateHouseholdName: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<HomeyUser | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [isGuest, setIsGuest] = useState(false);

  useEffect(() => {
    let active = true;
    const savedGuest = localStorage.getItem(GUEST_STORAGE_KEY);
    const savedHousehold = localStorage.getItem("homeyx_household_name") || "บ้านสุขสันต์";

    if (savedGuest) {
      try {
        const parsed = JSON.parse(savedGuest);
        setUser({
          uid: parsed.uid || "guest-user",
          email: parsed.email || "guest@homeyx.local",
          displayName: parsed.displayName || "ผู้ใช้งานชั่วคราว (Guest)",
          householdName: savedHousehold,
          role: "owner",
        });
        setIsGuest(true);
      } catch {
        // ignore
      }
    }

    const applyFirebaseUser = (fUser: FirebaseUser | null) => {
      if (!active) return;
      setFirebaseUser(fUser);
      if (fUser) {
        setIsGuest(false);
        setUser({
          uid: fUser.uid,
          email: fUser.email || "user@google.com",
          displayName: fUser.displayName || "สมาชิกในบ้าน",
          photoURL: fUser.photoURL || undefined,
          householdName: localStorage.getItem("homeyx_household_name") || savedHousehold,
          role: "owner",
        });
        localStorage.removeItem(GUEST_STORAGE_KEY);
      } else if (!localStorage.getItem(GUEST_STORAGE_KEY)) {
        setUser(null);
      }
    };

    let unsub: (() => void) | undefined;

    const initAuth = async () => {
      // Wait for any pending redirect result before finalizing initialization
      if (isFirebaseConfigured) {
        try {
          const res = await getRedirectResult(auth);
          if (res?.user && active) {
            applyFirebaseUser(res.user);
            toast.success(`ยินดีต้อนรับ ${res.user.displayName || "เข้าสู่ระบบ"}!`);
          }
        } catch (err: any) {
          if (err?.code && err.code !== "auth/credential-already-in-use") {
            console.error("Redirect sign in error:", err);
            toast.error(`เข้าสู่ระบบไม่สำเร็จ: ${err?.code || err?.message}`);
          }
        }
      }

      try {
        unsub = onAuthStateChanged(auth, (fUser) => {
          applyFirebaseUser(fUser);
          if (active) setInitialized(true);
        });
      } catch {
        if (active) setInitialized(true);
      }
    };

    initAuth();

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, []);

  async function loginWithGoogle() {
    if (!isFirebaseConfigured) {
      toast.error("ยังไม่ได้ตั้งค่า Firebase API Key ในระบบ กรุณาตรวจสอบ .env");
      throw new Error("Firebase not configured");
    }

    const isSameOriginAuth =
      typeof window !== "undefined" && auth.config.authDomain === window.location.hostname;
    const isMobile =
      typeof window !== "undefined" &&
      (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "") ||
        window.innerWidth <= 768);
    const isStandalonePWA =
      typeof window !== "undefined" &&
      ((window.navigator as any).standalone === true ||
        window.matchMedia("(display-mode: standalone)").matches);

    try {
      setLoading(true);

      // When authDomain is same-origin (homeyx.vercel.app) AND user is on mobile or PWA standalone,
      // signInWithRedirect runs in-app on the same origin without window.opener issues.
      if (isSameOriginAuth && (isMobile || isStandalonePWA)) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }

      const res = await signInWithPopup(auth, googleProvider);
      const savedHousehold = localStorage.getItem("homeyx_household_name") || "บ้านสุขสันต์";
      setFirebaseUser(res.user);
      setIsGuest(false);
      setUser({
        uid: res.user.uid,
        email: res.user.email || "user@google.com",
        displayName: res.user.displayName || "สมาชิกในบ้าน",
        photoURL: res.user.photoURL || undefined,
        householdName: savedHousehold,
        role: "owner",
      });
      localStorage.removeItem(GUEST_STORAGE_KEY);
      toast.success(`ยินดีต้อนรับ ${res.user.displayName || "เข้าสู่ระบบ"}!`);
    } catch (err: any) {
      console.error("Google sign in error:", err);
      const isSameOriginAuth =
        typeof window !== "undefined" && auth.config.authDomain === window.location.hostname;

      // Only fallback to redirect if authDomain is same-origin (proxied),
      // otherwise cross-origin redirect triggers "missing initial state" on mobile/PWA.
      if (err?.code === "auth/popup-blocked" && isSameOriginAuth) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          console.error("Fallback redirect sign in error:", redirectErr);
        }
      }

      if (err?.code === "auth/popup-blocked") {
        toast.error("เบราว์เซอร์บล็อกหน้าต่าง Google Login กรุณาลองเข้าสู่ระบบด้วยอีเมล หรือเปิดผ่าน Safari/Chrome ปกติ");
      } else if (err?.code !== "auth/popup-closed-by-user" && err?.code !== "auth/cancelled-popup-request") {
        toast.error(`เข้าสู่ระบบด้วย Google ไม่สำเร็จ กรุณาลองเข้าสู่ระบบด้วยอีเมลหรือเข้าใช้งานทันที`);
      }
      throw err;
    } finally {
      setLoading(false);
    }
  }

  async function loginWithEmail(email: string, password: string) {
    if (!isFirebaseConfigured) {
      toast.error("ยังไม่ได้ตั้งค่า Firebase ในระบบ");
      throw new Error("Firebase not configured");
    }
    try {
      setLoading(true);
      const res = await signInWithEmailAndPassword(auth, email.trim(), password);
      const savedHousehold = localStorage.getItem("homeyx_household_name") || "บ้านสุขสันต์";
      setFirebaseUser(res.user);
      setIsGuest(false);
      setUser({
        uid: res.user.uid,
        email: res.user.email || email.trim(),
        displayName: res.user.displayName || email.split("@")[0] || "สมาชิกในบ้าน",
        photoURL: res.user.photoURL || undefined,
        householdName: savedHousehold,
        role: "owner",
      });
      localStorage.removeItem(GUEST_STORAGE_KEY);
      toast.success(`ยินดีต้อนรับ ${res.user.displayName || email.split("@")[0]}!`);
    } catch (err: any) {
      console.error("Email sign in error:", err);
      if (err?.code === "auth/invalid-credential" || err?.code === "auth/wrong-password" || err?.code === "auth/user-not-found") {
        toast.error("อีเมลหรือรหัสผ่านไม่ถูกต้อง");
      } else if (err?.code === "auth/operation-not-allowed") {
        toast.error("ยังไม่ได้เปิดใช้งานระบบอีเมลใน Firebase Console");
      } else {
        toast.error(`เข้าสู่ระบบไม่สำเร็จ: ${err?.message || err?.code}`);
      }
      throw err;
    } finally {
      setLoading(false);
    }
  }

  async function registerWithEmail(email: string, password: string, displayName?: string) {
    if (!isFirebaseConfigured) {
      toast.error("ยังไม่ได้ตั้งค่า Firebase ในระบบ");
      throw new Error("Firebase not configured");
    }
    try {
      setLoading(true);
      const res = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const finalName = displayName?.trim() || email.split("@")[0] || "สมาชิกในบ้าน";
      try {
        await updateProfile(res.user, { displayName: finalName });
      } catch {
        // ignore profile update error
      }
      const savedHousehold = localStorage.getItem("homeyx_household_name") || "บ้านสุขสันต์";
      setFirebaseUser(res.user);
      setIsGuest(false);
      setUser({
        uid: res.user.uid,
        email: res.user.email || email.trim(),
        displayName: finalName,
        householdName: savedHousehold,
        role: "owner",
      });
      localStorage.removeItem(GUEST_STORAGE_KEY);
      toast.success(`สร้างบัญชีและเข้าสู่ระบบสำเร็จ!`);
    } catch (err: any) {
      console.error("Email register error:", err);
      if (err?.code === "auth/email-already-in-use") {
        toast.error("อีเมลนี้มีบัญชีอยู่แล้ว กรุณากดเข้าสู่ระบบ");
      } else if (err?.code === "auth/weak-password") {
        toast.error("รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร");
      } else if (err?.code === "auth/operation-not-allowed") {
        toast.error("ยังไม่ได้เปิดใช้งานระบบอีเมลใน Firebase Console");
      } else {
        toast.error(`สมัครสมาชิกไม่สำเร็จ: ${err?.message || err?.code}`);
      }
      throw err;
    } finally {
      setLoading(false);
    }
  }

  async function loginAsGuest(name = "เจ้าของบ้าน (โหมดเข้าใช้งานทันที)") {
    try {
      if (isFirebaseConfigured) {
        setLoading(true);
        const cred = await signInAnonymously(auth);
        const guestUser: HomeyUser = {
          uid: cred.user.uid,
          email: "guest@homeyx.cloud",
          displayName: name,
          householdName: localStorage.getItem("homeyx_household_name") || "บ้านสุขสันต์",
          role: "owner",
        };
        setUser(guestUser);
        setIsGuest(false);
        toast.success("เชื่อมต่อฐานข้อมูลออนไลน์ (Cloud Database) เรียบร้อย! 🟢");
        return;
      }
    } catch (e) {
      console.warn("Anonymous auth fallback:", e);
    } finally {
      setLoading(false);
    }

    const guestUser: HomeyUser = {
      uid: "guest-user",
      email: "guest@homeyx.local",
      displayName: name,
      householdName: localStorage.getItem("homeyx_household_name") || "บ้านสุขสันต์",
      role: "owner",
    };
    localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(guestUser));
    setUser(guestUser);
    setIsGuest(true);
    toast.success("เข้าสู่ระบบเรียบร้อย");
  }

  async function logout() {
    try {
      if (firebaseUser) {
        await signOut(auth);
      }
    } catch {
      // ignore
    }
    localStorage.removeItem(GUEST_STORAGE_KEY);
    setFirebaseUser(null);
    setUser(null);
    setIsGuest(false);
    toast.info("ออกจากระบบแล้ว");
  }

  function updateHouseholdName(name: string) {
    localStorage.setItem("homeyx_household_name", name);
    setUser((prev) => (prev ? { ...prev, householdName: name } : null));
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        loading,
        initialized,
        isGuest,
        isConfigured: isFirebaseConfigured,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        loginAsGuest,
        logout,
        updateHouseholdName,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
