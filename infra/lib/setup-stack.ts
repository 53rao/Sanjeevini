import * as cdk from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import { Construct } from 'constructs';

/** Phase 0 cost alert. This is an alert only; it does not stop AWS resources. */
export class SetupStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const alertEmail = new cdk.CfnParameter(this, 'AlertEmail', {
      type: 'String',
      description: 'Address for monthly AWS cost notifications.',
      allowedPattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
      constraintDescription: 'Enter a valid email address.',
    });
    const monthlyLimit = new cdk.CfnParameter(this, 'MonthlyLimitUsd', {
      type: 'Number',
      minValue: 1,
      description: 'Monthly cost alert threshold in USD. Alerts do not cap spending.',
    });

    new budgets.CfnBudget(this, 'MonthlyCostBudget', {
      budget: {
        budgetName: 'invasivetrace-monthly-cost',
        budgetLimit: { amount: monthlyLimit.valueAsNumber, unit: 'USD' },
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
      },
      notificationsWithSubscribers: [
        {
          notification: {
            notificationType: 'ACTUAL',
            comparisonOperator: 'GREATER_THAN',
            threshold: 80,
            thresholdType: 'PERCENTAGE',
          },
          subscribers: [{ address: alertEmail.valueAsString, subscriptionType: 'EMAIL' }],
        },
        {
          notification: {
            notificationType: 'FORECASTED',
            comparisonOperator: 'GREATER_THAN',
            threshold: 100,
            thresholdType: 'PERCENTAGE',
          },
          subscribers: [{ address: alertEmail.valueAsString, subscriptionType: 'EMAIL' }],
        },
      ],
    });
  }
}
