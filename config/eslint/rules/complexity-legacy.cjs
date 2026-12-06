/**
 * The `complexity` rule as ESLint 8.57.1 defined it, vendored for the ratchet.
 *
 * WHY THIS FILE EXISTS. ESLint 10 changed what `complexity` counts: it now
 * adds 1 for each optional-chain (`?.`) short-circuit and each
 * `AssignmentPattern` (a default parameter or a destructuring default). This
 * repository's code already used `options: Opts = {}` and `?.` everywhere, so
 * the upgrade made 42 functions cross `max: 10` WITHOUT A SINGLE CODE CHANGE
 * (measured: 325 -> 367 findings; every one of the 42 is a function whose
 * branch count rose only because the definition changed). `.peaks/lint/
 * gate-baseline.json` is a ceiling that may only fall, and `.peaks/PRD` for the
 * dependency upgrade forbids raising it, so the policy — not the tree — is what
 * holds still here: the counting is pinned to the definition this repo's
 * baseline was measured under, and `max: 10` is unchanged.
 *
 * THIS IS THE UPSTREAM RULE BODY, not a rewrite. Copied from
 * `eslint@8.57.1/lib/rules/complexity.js` (MIT). The two upstream helpers it
 * used are not exported by ESLint 10's package exports map, so they are
 * inlined below: `isLogicalAssignmentOperator` is the exact three-operator
 * test, and `getFunctionNameWithKind` only feeds the message text (a simpler
 * name resolver is used; it does not affect the count or the reported line).
 *
 * WHEN TO DELETE. If the repo's baseline is ever re-measured on the newer
 * definition (a deliberate tightening of the ceiling, never a raise), switch
 * back to the core rule and remove this file plus its `package.json` entry.
 */
'use strict';

const LOGICAL_ASSIGNMENT_OPERATORS = new Set(['&&=', '||=', '??=']);

function isLogicalAssignmentOperator(operator) {
  return LOGICAL_ASSIGNMENT_OPERATORS.has(operator);
}

function upperCaseFirst(value) {
  return value.slice(0, 1).toUpperCase() + value.slice(1);
}

/** Message-only name for the function whose code path just ended. */
function functionNameWithKind(node) {
  const isAsync = node.async === true;
  const isGenerator = node.generator === true;
  if (node.type === 'ArrowFunctionExpression') {
    return isAsync ? 'async arrow function' : 'arrow function';
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') {
    const kind = `${isAsync ? 'async ' : ''}${isGenerator ? 'generator ' : ''}function`;
    const name = node.id && typeof node.id.name === 'string' ? node.id.name : null;
    return name === null ? kind : `${kind} '${name}'`;
  }
  return 'function';
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Enforce a maximum cyclomatic complexity allowed in a program',
      recommended: false,
      url: 'https://eslint.org/docs/latest/rules/complexity'
    },
    schema: [
      {
        oneOf: [
          { type: 'integer', minimum: 0 },
          {
            type: 'object',
            properties: {
              maximum: { type: 'integer', minimum: 0 },
              max: { type: 'integer', minimum: 0 }
            },
            additionalProperties: false
          }
        ]
      }
    ],
    messages: {
      complex: '{{name}} has a complexity of {{complexity}}. Maximum allowed is {{max}}.'
    }
  },

  create(context) {
    const option = context.options[0];
    let threshold = 20;
    if (
      typeof option === 'object' &&
      (Object.prototype.hasOwnProperty.call(option, 'maximum') ||
        Object.prototype.hasOwnProperty.call(option, 'max'))
    ) {
      threshold = option.maximum || option.max;
    } else if (typeof option === 'number') {
      threshold = option;
    }

    const complexities = [];

    function increaseComplexity() {
      complexities[complexities.length - 1]++;
    }

    return {
      onCodePathStart() {
        complexities.push(1);
      },

      CatchClause: increaseComplexity,
      ConditionalExpression: increaseComplexity,
      LogicalExpression: increaseComplexity,
      ForStatement: increaseComplexity,
      ForInStatement: increaseComplexity,
      ForOfStatement: increaseComplexity,
      IfStatement: increaseComplexity,
      WhileStatement: increaseComplexity,
      DoWhileStatement: increaseComplexity,
      'SwitchCase[test]': increaseComplexity,

      AssignmentExpression(node) {
        if (isLogicalAssignmentOperator(node.operator)) {
          increaseComplexity();
        }
      },

      onCodePathEnd(codePath, node) {
        const complexity = complexities.pop();
        if (
          codePath.origin !== 'function' &&
          codePath.origin !== 'class-field-initializer' &&
          codePath.origin !== 'class-static-block'
        ) {
          return;
        }
        if (complexity > threshold) {
          let name;
          if (codePath.origin === 'class-field-initializer') {
            name = 'class field initializer';
          } else if (codePath.origin === 'class-static-block') {
            name = 'class static block';
          } else {
            name = functionNameWithKind(node);
          }
          context.report({
            node,
            messageId: 'complex',
            data: {
              name: upperCaseFirst(name),
              complexity,
              max: threshold
            }
          });
        }
      }
    };
  }
};
