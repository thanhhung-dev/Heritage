"use client";

import { useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { ArrowRightOutlined, CheckCircleOutlined, EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";
import { Alert, Button, Input, type InputRef } from "antd";
import logo from "@/access/icons/auth-logo.svg";
import { API_BASE_URL } from "@/config/api";

const ORANGE = "#f97316";

const inputStyle: CSSProperties = {
  backgroundColor: "#ffffff",
  border: "1px solid #5a6a88",
  borderRadius: "6px",
  height: "44px",
  fontSize: "14px",
  color: "#1f2937",
  fontWeight: 500,
  boxShadow: "none",
};

const buttonStyle: CSSProperties = {
  backgroundColor: ORANGE,
  border: "none",
  borderRadius: "6px",
  height: "44px",
  color: "#ffffff",
  fontWeight: 500,
  fontSize: "14px",
  width: "100%",
  boxShadow: "none",
};

function validateSetupPassword(value: string): string {
  if (!value) return "Enter a password.";
  if (value.length < 12) return "Password must be at least 12 characters long.";
  return "";
}

export function SetupPasswordForm() {
  const id = useId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";

  const newPasswordRef = useRef<InputRef>(null);
  const confirmPasswordRef = useRef<InputRef>(null);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [touched, setTouched] = useState({ newPassword: false, confirmPassword: false });
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [apiError, setApiError] = useState("");

  const newPasswordError = touched.newPassword ? validateSetupPassword(newPassword) : "";
  const confirmPasswordError =
    touched.confirmPassword && newPassword !== confirmPassword ? "Passwords do not match." : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTouched({ newPassword: true, confirmPassword: true });
    setApiError("");

    if (!token) {
      setApiError("This setup link is invalid or incomplete. Ask an administrator to resend your setup email.");
      return;
    }

    const passwordError = validateSetupPassword(newPassword);
    if (passwordError) {
      setApiError(passwordError);
      newPasswordRef.current?.focus();
      return;
    }

    if (newPassword !== confirmPassword) {
      setApiError("Passwords do not match.");
      confirmPasswordRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch(`${API_BASE_URL.replace(/\/+$/, "")}/auth/setup-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        cache: "no-store",
        body: JSON.stringify({ token, new_password: newPassword }),
      });

      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const detail =
          body && typeof body === "object" && "detail" in body && typeof body.detail === "string"
            ? body.detail
            : "Could not complete account setup. Ask your administrator to resend the setup email.";
        setApiError(detail);
        return;
      }

      setSubmitted(true);
    } catch {
      setApiError("Could not reach the authentication server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div
        style={{
          minHeight: "100vh",
          backgroundColor: "#ffffff",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          paddingTop: "6vh",
        }}
      >
        <div style={{ width: "100%", maxWidth: "400px", padding: "0 20px", textAlign: "center" }}>
          <Image
            src={logo}
            alt="Heritage"
            style={{ height: 32, width: "auto", marginBottom: 40 }}
            width={103}
            height={32}
            priority
          />

          <CheckCircleOutlined style={{ fontSize: 48, color: "#22c55e", marginBottom: 20 }} />

          <h1 style={{ fontSize: 24, fontWeight: 600, color: "#374151", margin: "0 0 12px" }}>
            Account Setup Complete
          </h1>

          <p style={{ fontSize: 14, color: "#6b7280", margin: "0 0 24px" }}>
            Your password is saved. You can now sign in to your Heritage workspace account.
          </p>

          <Button type="primary" style={buttonStyle} onClick={() => router.push("/sign-in")}>
            Log In Now
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        backgroundColor: "#ffffff",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        paddingTop: "6vh",
      }}
    >
      <form onSubmit={submit} noValidate style={{ width: "100%", maxWidth: "400px", padding: "0 20px" }}>
        <Image
          src={logo}
          alt="Heritage"
          style={{ display: "block", height: 32, width: "auto", margin: "0 auto 40px" }}
          width={103}
          height={32}
          priority
        />

        <h1 style={{ textAlign: "center", fontSize: 24, fontWeight: 600, color: "#374151", margin: "0 0 24px" }}>
          Set Up Your Password
        </h1>

        {apiError && (
          <Alert
            showIcon
            type="error"
            message={apiError}
            style={{
              backgroundColor: "#ffffff",
              border: "1px solid #fecaca",
              color: "#dc2626",
              borderRadius: 6,
              marginBottom: 16,
              textAlign: "left",
            }}
            closable
            onClose={() => setApiError("")}
          />
        )}

        <Input.Password
          ref={newPasswordRef}
          id={`${id}-new-password`}
          name="new-password"
          placeholder="New Password"
          autoComplete="new-password"
          required
          status={newPasswordError ? "error" : undefined}
          value={newPassword}
          aria-invalid={Boolean(newPasswordError)}
          iconRender={visible =>
            visible ? (
              <EyeOutlined style={{ color: "#4b5563", fontSize: 16 }} />
            ) : (
              <EyeInvisibleOutlined style={{ color: "#4b5563", fontSize: 16 }} />
            )
          }
          onChange={event => setNewPassword(event.target.value)}
          onBlur={() => setTouched(prev => ({ ...prev, newPassword: true }))}
          style={{ ...inputStyle, marginBottom: 12 }}
        />

        <Input.Password
          ref={confirmPasswordRef}
          id={`${id}-confirm-password`}
          name="confirm-password"
          placeholder="Confirm Password"
          autoComplete="new-password"
          required
          status={confirmPasswordError ? "error" : undefined}
          value={confirmPassword}
          aria-invalid={Boolean(confirmPasswordError)}
          iconRender={visible =>
            visible ? (
              <EyeOutlined style={{ color: "#4b5563", fontSize: 16 }} />
            ) : (
              <EyeInvisibleOutlined style={{ color: "#4b5563", fontSize: 16 }} />
            )
          }
          onChange={event => setConfirmPassword(event.target.value)}
          onBlur={() => setTouched(prev => ({ ...prev, confirmPassword: true }))}
          style={{ ...inputStyle, marginBottom: 16 }}
        />

        <Button
          htmlType="submit"
          type="primary"
          icon={<ArrowRightOutlined />}
          iconPosition="end"
          disabled={!newPassword || !confirmPassword || submitting}
          loading={submitting}
          style={buttonStyle}
        >
          Complete Setup
        </Button>

        <p
          style={{
            textAlign: "center",
            fontSize: "12px",
            color: "#9ca3af",
            marginTop: "24px",
            lineHeight: "1.6",
            padding: "0 16px",
          }}
        >
          Password must be at least 12 characters. Invitation links expire after 24 hours and work once.
        </p>
      </form>
    </div>
  );
}
