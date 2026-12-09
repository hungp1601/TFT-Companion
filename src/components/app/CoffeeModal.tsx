import { useI18n } from "../../i18n";
import { IconClose, IconPayPal } from "../icons";

interface CoffeeModalProps {
  onClose: () => void;
}

export function CoffeeModal({ onClose }: CoffeeModalProps) {
  const { locale } = useI18n();
  const closeLabel = locale === "vi" ? "Đóng" : "Close";

  return (
    <dialog
      open
      className="hex-coffee-backdrop"
      aria-modal="true"
      aria-label={locale === "vi" ? "Mời ly cà phê" : "Buy Me a Coffee"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="hex-coffee-modal">
        <div className="hex-coffee-head">
          <strong>{locale === "vi" ? "Mời mình ly cà phê" : "Buy Me a Coffee"}</strong>
          <button
            type="button"
            className="hex-coffee-close"
            onClick={onClose}
            aria-label={closeLabel}
            title={closeLabel}
          >
            <IconClose size={14} />
          </button>
        </div>
        <p className="hex-coffee-desc">
          {locale === "vi"
            ? "Cảm ơn bạn đã sử dụng HexForge Companion! Ủng hộ mình qua PayPal (quốc tế) hoặc quét mã MoMo / VietQR bên dưới nhé."
            : "Thanks for using HexForge Companion! Support development via PayPal (international) or scan the MoMo / VietQR code below."}
        </p>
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
  );
}
