import { renderAdminNavigation } from '../../../shared/dust-wave-platform/packages/admin-shell/src/navigation.js';

export function dashboardHeader(page, local = false) {
  const content = local ? '/admin/content/' : '/admin/forms/content/';
  const forms = '/admin/forms/#edit';
  const navigation = renderAdminNavigation([[content,'Content'],[forms,'Forms']],page === 'forms' ? forms : content,'Admin');
  return `<header>
    <div class="frame">
      <a href="${content}" class="brand" aria-label="Fronteras content">Fronteras</a>
      ${navigation}
      ${local?'<span class="local">Local preview</span>':'<button data-account type="button" hidden>Account</button>'}
      <button class="theme" data-appearance-toggle aria-label="Dark mode" title="Switch appearance">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/>
          <path fill="currentColor" d="M12 3a9 9 0 0 1 0 18Z"/>
        </svg>
      </button>
    </div>
  </header>`;
}
