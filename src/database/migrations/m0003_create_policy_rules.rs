use rainier_framework::database::Step;

use crate::app::models::PolicyRule;

#[must_use]
pub fn migration() -> Step {
    Step::create_table::<PolicyRule>("0003_create_policy_rules")
}
