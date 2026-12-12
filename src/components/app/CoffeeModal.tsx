import { useRef } from "react";
import { useI18n } from "../../i18n";
import { IconClose, IconCoffee, IconPayPal } from "../icons";

export function CoffeeModal() {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const tip = t("header.coffeeTip");
  const closeLabel = t("coffee.close");

  return (
    <>
      <button
        type="button"
        className="hex-coffee-btn"
        onClick={() => dialog.current?.showModal()}
        aria-haspopup="dialog"
        aria-label={tip}
        title={tip}
      >
        <IconCoffee size={14} />
      </button>
      <dialog
        ref={dialog}
        className="hex-coffee-backdrop"
        aria-label={t("coffee.title")}
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="hex-coffee-modal">
          <div className="hex-coffee-head">
            <strong>{t("coffee.title")}</strong>
            <button
              type="button"
              className="hex-coffee-close"
              onClick={() => dialog.current?.close()}
              aria-label={closeLabel}
              title={closeLabel}
            >
              <IconClose size={14} />
            </button>
          </div>
          <p className="hex-coffee-desc">{t("coffee.message")}</p>
          <a
            className="hex-coffee-paypal"
            href="https://paypal.me/eddypahm"
            target="_blank"
            rel="noopener noreferrer"
            title="paypal.me/eddypahm"
          >
            <IconPayPal size={14} />
            <span>PayPal · paypal.me/eddypahm</span>
          </a>
          <img className="hex-coffee-qr" src="/momo-qr.jpg" alt="MoMo / VietQR - PHAM VIET HUNG" />
          <span className="hex-coffee-name">PHAM VIET HUNG · MoMo / VietQR (VN)</span>
        </div>
      </dialog>
    </>
  );
}
